package espn

import (
	"os"
	"testing"
)

func TestNewsURL(t *testing.T) {
	t.Parallel()
	got := NewsURL("fifa.world")
	want := "https://site.web.api.espn.com/apis/site/v2/sports/soccer/fifa.world/news"
	if got != want {
		t.Fatalf("NewsURL() = %q, want %q", got, want)
	}
}

func TestMapNews(t *testing.T) {
	t.Parallel()
	raw := []byte(`{
      "articles": [
        {
          "id": 49233296,
          "headline": "World Cup headline",
          "description": "Description",
          "published": "2026-08-10T12:00:00Z",
          "byline": "ESPN",
          "images": [{"url": "https://a.espncdn.com/photo/image.jpg"}],
          "links": {"web": {"href": "https://www.espn.com/soccer/story/_/id/49233296"}}
        },
        {
          "headline": "Fallback identifier",
          "images": [],
          "links": {"web": {"href": "https://www.espn.com/soccer/story/_/id/2"}}
        },
        {"headline": "No URL"},
        {"links": {"web": {"href": "https://www.espn.com/soccer/story/_/id/3"}}}
      ]
    }`)

	articles, err := MapNews(raw)
	if err != nil {
		t.Fatalf("MapNews() error = %v", err)
	}
	if len(articles) != 2 {
		t.Fatalf("len(MapNews()) = %d, want 2", len(articles))
	}
	first := articles[0]
	if first.ID != "49233296" || first.Headline != "World Cup headline" || first.URL != "https://www.espn.com/soccer/story/_/id/49233296" || first.Image == nil || *first.Image != "https://a.espncdn.com/photo/image.jpg" {
		t.Fatalf("first article = %+v", first)
	}
	second := articles[1]
	if second.ID != "Fallback identifier" || second.Image != nil {
		t.Fatalf("fallback article = %+v", second)
	}
}

func TestMapNewsRejectsMalformedJSON(t *testing.T) {
	t.Parallel()
	if _, err := MapNews([]byte(`{"articles":`)); err == nil {
		t.Fatal("MapNews() error = nil, want malformed JSON error")
	}
}

func TestMapNewsMissingArticlesIsEmptyNotNil(t *testing.T) {
	t.Parallel()
	articles, err := MapNews([]byte(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if articles == nil || len(articles) != 0 {
		t.Fatalf("MapNews() = %#v, want non-nil empty slice", articles)
	}
}

func TestMapNewsNullIDFallsBackToHeadline(t *testing.T) {
	t.Parallel()
	articles, err := MapNews([]byte(`{"articles":[{"id":null,"headline":"Fallback","links":{"web":{"href":"https://www.espn.com/soccer/story/_/id/fallback"}}}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(articles) != 1 || articles[0].ID != "Fallback" {
		t.Fatalf("articles = %+v", articles)
	}
}

func TestMapNewsExplicitEmptyIDMatchesNullishFrontendSemantics(t *testing.T) {
	t.Parallel()
	articles, err := MapNews([]byte(`{"articles":[{"id":"","headline":"Headline","links":{"web":{"href":"https://www.espn.com/soccer/story/_/id/empty"}}}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(articles) != 1 || articles[0].ID != "" {
		t.Fatalf("articles = %+v", articles)
	}
}

func TestMapNewsRecordedFixture(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("testdata/espn-news.json")
	if err != nil {
		t.Fatal(err)
	}
	articles, err := MapNews(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(articles) != 6 || articles[0].ID != "49233296" || articles[0].Byline != "ESPN" || articles[0].Image == nil {
		t.Fatalf("fixture articles = %+v", articles)
	}
}

func TestMapNewsObservationRequiresCompleteCollection(t *testing.T) {
	const article = `{"headline":"News","links":{"web":{"href":"https://www.espn.com/soccer/story/_/id/news"}}}`
	for _, tc := range []struct {
		name, raw string
		count     int
		valid     bool
	}{
		{"explicit empty", `{"articles":[],"count":0,"pagination":{"total":0,"pageCount":0}}`, 0, true},
		{"complete page", `{"articles":[` + article + `],"count":1,"pagination":{"total":1,"pageCount":1,"pageIndex":1,"next":null}}`, 1, true},
		{"missing collection", `{}`, 0, false},
		{"null collection", `{"articles":null}`, 0, false},
		{"unusable article", `{"articles":[{}]}`, 0, false},
		{"partial empty", `{"articles":[],"pagination":{"total":1,"pageCount":2}}`, 0, false},
		{"truncated nonempty", `{"articles":[` + article + `],"truncated":true}`, 0, false},
		{"filled page unknown total", `{"articles":[` + article + `],"pagination":{"pageSize":1}}`, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			articles, err := MapNewsObservation([]byte(tc.raw))
			if tc.valid {
				if err != nil || articles == nil || len(articles) != tc.count {
					t.Fatalf("accepted collection=%+v err=%v", articles, err)
				}
			} else if err == nil {
				t.Fatalf("partial collection accepted: %+v", articles)
			}
		})
	}
}

func TestNewsRequiresEditionLeagueTag(t *testing.T) {
	body := []byte(`{"articles":[{"headline":"NWSL","links":{"web":{"href":"https://www.espn.com/soccer/story/_/id/n"}},"categories":[{"type":"league","leagueId":2323}]},{"headline":"Manchester United","links":{"web":{"href":"https://www.espn.com/soccer/story/_/id/m"}},"categories":[{"type":"league","id":2323,"leagueId":600}]}]}`)
	rows, err := MapLeagueNewsObservation(body, "2323")
	if err != nil || len(rows) != 1 || rows[0].Headline != "NWSL" {
		t.Fatalf("attributed news = %v, %v", rows, err)
	}
	for _, raw := range [][]byte{body, []byte(`{"articles":[]}`)} {
		if _, err := MapLeagueNewsObservation(raw, "8675309"); err == nil {
			t.Fatal("unidentified news renewed an observation")
		}
	}
}

func TestMapNewsRejectsUntrustedLinksAndImages(t *testing.T) {
	t.Parallel()
	raw := []byte(`{
      "articles": [
        {"id": 1, "headline": "JS link", "links": {"web": {"href": "javascript:alert(1)"}}},
        {"id": 2, "headline": "HTTP link", "links": {"web": {"href": "http://www.espn.com/soccer/story/_/id/2"}}},
        {"id": 3, "headline": "Foreign host", "links": {"web": {"href": "https://evil.example/story"}}},
        {
          "id": 4,
          "headline": "Bad image only",
          "images": [{"url": "https://evil.example/tracker.png"}],
          "links": {"web": {"href": "https://www.espn.com/soccer/story/_/id/4"}}
        }
      ]
    }`)
	articles, err := MapNews(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(articles) != 1 || articles[0].ID != "4" || articles[0].Image != nil {
		t.Fatalf("unexpected articles = %+v", articles)
	}
}
