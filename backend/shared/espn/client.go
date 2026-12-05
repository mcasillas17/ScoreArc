// Package espn is a Go port of the frontend's ESPN read-through data layer
// (src/server/data/endpoints.ts + providers/*.ts): a thin HTTP client plus
// endpoint builders and mappers from ESPN's raw JSON into our domain types.
package espn

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/mcasillas17/scorearc-backend/shared/httphealth"
)

// site is the base for the ESPN "site API" soccer endpoints (scoreboard,
// summary, statistics, roster, news). We use site.web.api.espn.com rather than
// Akamai-fronted site.api.espn.com because Akamai rejects Fly.io IAD egress
// with 403 while site.web.api.espn.com serves identical payloads from ESPN's
// direct host (same as webCommonBase). Standings live on the v2 path below.
const (
	siteHost      = "https://site.web.api.espn.com"
	site          = siteHost + "/apis/site/v2/sports/soccer"
	webCommonBase = siteHost + "/apis/common/v3/sports/soccer"
)

// ScoreboardURL mirrors endpoints.ts's scoreboardUrl(slug, range?).
// datesRange is ESPN's `dates` query param (e.g. "20260611-20260712");
// pass "" to omit it.
func ScoreboardURL(slug, datesRange string) string {
	if datesRange != "" {
		return fmt.Sprintf("%s/%s/scoreboard?dates=%s", site, slug, datesRange)
	}
	return fmt.Sprintf("%s/%s/scoreboard", site, slug)
}

func ScoreboardURLWithLimit(slug, datesRange string, limit int) string {
	base := ScoreboardURL(slug, datesRange)
	separator := "?"
	if strings.Contains(base, "?") {
		separator = "&"
	}
	return fmt.Sprintf("%s%slimit=%d", base, separator, limit)
}

// StandingsURL mirrors endpoints.ts's standingsUrl(slug). Standings live on
// the v2 (non-site) API path, unlike the other endpoints.
func StandingsURL(slug string, seasonYear ...int) string {
	base := fmt.Sprintf("%s/apis/v2/sports/soccer/%s/standings", siteHost, slug)
	if len(seasonYear) > 0 {
		return fmt.Sprintf("%s?season=%d", base, seasonYear[0])
	}
	return base
}

// SummaryURL mirrors endpoints.ts's summaryUrl(slug, event).
func SummaryURL(slug, event string) string {
	return fmt.Sprintf("%s/%s/summary?event=%s", site, slug, event)
}

// StatisticsURL mirrors endpoints.ts's statisticsUrl(slug) (top scorers).
func StatisticsURL(slug string, seasonYear int) string {
	return fmt.Sprintf("%s/%s/statistics?season=%d", site, slug, seasonYear)
}

func TeamRosterURL(slug, teamID string) string {
	return fmt.Sprintf("%s/%s/teams/%s/roster",
		site, url.PathEscape(slug), url.PathEscape(teamID))
}

func webCommon(slug string) string {
	return fmt.Sprintf("%s/%s", webCommonBase, url.PathEscape(slug))
}

func AthleteBioURL(slug, athleteID string) string {
	return fmt.Sprintf("%s/athletes/%s/bio",
		webCommon(slug), url.PathEscape(athleteID))
}

const (
	maxResponseBytes = 16 << 20
	maxRetryDelay    = 30 * time.Second
)

// Options configures the ESPN client.
type Options struct {
	HTTPLog     *slog.Logger
	HTTP        *http.Client
	MaxAttempts int
	BaseDelay   time.Duration
}

// Client is a bounded, retrying keyless HTTP client for ESPN's public API.
type Client struct {
	httpLog     *slog.Logger
	HTTP        *http.Client
	maxAttempts int
	baseDelay   time.Duration
}

// HTTPStatusError retains the endpoint and bounded provider response while
// allowing callers to distinguish a rejected range from transport/JSON errors.
type HTTPStatusError struct {
	URL        string
	StatusCode int
	Body       string
}

func (e *HTTPStatusError) Error() string {
	return fmt.Sprintf("espn %s: %d %s", e.URL, e.StatusCode, e.Body)
}

// New returns a Client with a sane default timeout.
func New() *Client {
	return NewWithOptions(Options{})
}

// NewWithOptions returns a client with explicit testable transport settings.
func NewWithOptions(opts Options) *Client {
	if opts.HTTP == nil {
		opts.HTTP = &http.Client{Timeout: 15 * time.Second}
	}
	if opts.MaxAttempts <= 0 {
		opts.MaxAttempts = 3
	}
	if opts.BaseDelay <= 0 {
		opts.BaseDelay = 250 * time.Millisecond
	}
	return &Client{
		HTTP:        opts.HTTP,
		httpLog:     opts.HTTPLog,
		maxAttempts: opts.MaxAttempts,
		baseDelay:   opts.BaseDelay,
	}
}

// GetJSON fetches url and decodes the JSON body into out.
func (c *Client) GetJSON(ctx context.Context, url string, out any) error {
	for attempt := 1; attempt <= c.maxAttempts; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		retryAfter, retry, err := c.getJSONOnce(ctx, url, out, attempt)
		if err == nil {
			return nil
		}
		if !retry || attempt == c.maxAttempts {
			return err
		}
		delay := c.baseDelay << (attempt - 1)
		if retryAfter > delay {
			delay = retryAfter
		}
		if delay > maxRetryDelay {
			delay = maxRetryDelay
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
	return fmt.Errorf("espn %s: attempts exhausted", url)
}

func endpointFamily(url *url.URL) string {
	switch family := path.Base(url.Path); family {
	case "scoreboard", "standings", "summary", "statistics", "roster", "bio", "plays", "officials", "odds", "news":
		return family
	default:
		return "other"
	}
}

func (c *Client) getJSONOnce(ctx context.Context, url string, out any, attempt int) (after time.Duration, retryable bool, resultErr error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return 0, false, err
	}
	res, observation, err := httphealth.Do(c.HTTP, req, c.httpLog, endpointFamily(req.URL), attempt)
	size := -1
	defer func() { observation.Finish(size, resultErr) }()
	if err != nil {
		return 0, true, err
	}
	defer res.Body.Close()

	body, err := io.ReadAll(io.LimitReader(res.Body, maxResponseBytes+1))
	size = len(body)
	if err != nil {
		return 0, true, err
	}
	if len(body) > maxResponseBytes {
		return 0, false, fmt.Errorf("espn response exceeds %d bytes", maxResponseBytes)
	}
	if res.StatusCode != http.StatusOK {
		retry := res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500
		return parseRetryAfter(res.Header.Get("Retry-After"), time.Now()), retry,
			&HTTPStatusError{URL: url, StatusCode: res.StatusCode, Body: validUTF8Prefix(body, 200)}
	}

	// Scoreboard window limits count the full response, including outer whitespace.
	// RawMessage.UnmarshalJSON receives only the JSON value.
	if raw, ok := out.(*json.RawMessage); ok && raw != nil && json.Valid(body) {
		*raw = body
		return 0, false, nil
	}
	if err := json.Unmarshal(body, out); err != nil {
		return 0, false, err
	}
	return 0, false, nil
}

func validUTF8Prefix(raw []byte, limit int) string {
	if len(raw) > limit {
		raw = raw[:limit]
	}
	return strings.ToValidUTF8(string(raw), "")
}

func parseRetryAfter(value string, now time.Time) time.Duration {
	seconds, err := strconv.Atoi(value)
	if err == nil && seconds > 0 {
		return min(time.Duration(seconds)*time.Second, maxRetryDelay)
	}
	retryAt, err := http.ParseTime(value)
	if err != nil || !retryAt.After(now) {
		return 0
	}
	return min(retryAt.Sub(now), maxRetryDelay)
}
