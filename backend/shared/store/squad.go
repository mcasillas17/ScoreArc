package store

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/mcasillas17/scorearc-backend/shared/model"
)

type resolvedSquadMember struct {
	playerID uuid.UUID
	member   model.SquadMember
}

// Daily roster corrections can remove a few departed players, but losing more
// than five at once is treated as a truncated upstream response unless the
// replacement is an edition-verified full squad (at least 18 players and at
// least half the stored membership, allowing post-transfer-window trims).
const (
	maxSquadMembershipShrink = 5
	minVerifiedTrimmedSquad  = 18
)

func (s *Store) ReplaceSquad(
	ctx context.Context,
	competitionID, seasonID, teamID, source string,
	members []model.SquadMember,
	playerIDs map[string]uuid.UUID,
	editionVerified ...bool,
) error {
	if len(members) == 0 {
		return ErrEmptyReplacement
	}
	if playerIDs == nil {
		playerIDs = make(map[string]uuid.UUID, len(members))
	}

	resolved := make([]resolvedSquadMember, 0, len(members))
	for _, member := range members {
		playerID, ok := playerIDs[member.SourceID]
		if !ok {
			var err error
			playerID, err = s.Player(ctx, source, PlayerRef{
				SourceID:    member.SourceID,
				FullName:    member.FullName,
				Position:    member.Position,
				Nationality: member.Nationality,
			})
			if err != nil {
				return fmt.Errorf("resolve squad player %s: %w", member.SourceID, err)
			}
			playerIDs[member.SourceID] = playerID
		}
		resolved = append(resolved, resolvedSquadMember{playerID: playerID, member: member})
	}

	opCtx, cancel := boundedContext(ctx)
	defer cancel()
	tx, err := s.pool.Begin(opCtx)
	if err != nil {
		return err
	}
	defer rollback(opCtx, tx)
	if err := replaceSquad(opCtx, tx, competitionID, seasonID, teamID, source, resolved, true, editionVerified...); err != nil {
		return err
	}
	return observationFailure(tx.Commit(opCtx))
}

// Historical rosters provide edition facts. Only a current roster may refresh a
// previously resolved player's global identity.
func replaceSquad(opCtx context.Context, tx pgx.Tx, competitionID, seasonID, teamID, source string, resolved []resolvedSquadMember, updatePlayerProfiles bool, editionVerified ...bool) error {
	if err := lockResourceCollection(opCtx, tx, competitionID, seasonID, "squad", teamID); err != nil {
		return err
	}

	var existingCount int
	if err := tx.QueryRow(opCtx, `
SELECT count(*) FROM squad_membership
WHERE competition_id=$1 AND season_id=$2 AND team_id=$3`,
		competitionID, seasonID, teamID,
	).Scan(&existingCount); err != nil {
		return fmt.Errorf("count existing squad membership: %w", err)
	}
	verified := len(editionVerified) > 0 && editionVerified[0]
	plausibleTransferTrim := verified && len(resolved) >= minVerifiedTrimmedSquad && len(resolved)*2 >= existingCount
	if existingCount > len(resolved)+maxSquadMembershipShrink && !plausibleTransferTrim {
		return fmt.Errorf("%w: squad shrank from %d to %d players",
			ErrPartialReplacement, existingCount, len(resolved))
	}

	batch := &pgx.Batch{}
	keep := make([]uuid.UUID, 0, len(resolved))
	for order, row := range resolved {
		if updatePlayerProfiles {
			batch.Queue(`
UPDATE player SET
  birth_date   = COALESCE($2, birth_date),
  nationality  = COALESCE(NULLIF($3, ''), nationality),
  headshot_url = COALESCE(NULLIF($4, ''), headshot_url),
  full_name    = COALESCE(NULLIF($5, ''), full_name),
  flag_url     = CASE WHEN NULLIF($3, '') IS NULL THEN flag_url ELSE NULLIF($6, '') END,
  updated_at   = now()
WHERE id=$1`,
				row.playerID, row.member.BirthDate, row.member.Nationality, row.member.HeadshotURL, row.member.FullName, row.member.FlagURL,
			)
		}
		batch.Queue(`
INSERT INTO squad_membership
  (competition_id, season_id, team_id, player_id, shirt_number, position, source, roster_order)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
ON CONFLICT (competition_id, season_id, team_id, player_id) DO UPDATE SET
  shirt_number = EXCLUDED.shirt_number,
  position     = EXCLUDED.position,
  source       = EXCLUDED.source,
  roster_order = EXCLUDED.roster_order,
  updated_at   = now()`,
			competitionID, seasonID, teamID, row.playerID, row.member.Number,
			nullIfEmpty(row.member.Position), source, order,
		)
		keep = append(keep, row.playerID)

		if row.member.Stats == nil {
			continue
		}
		stats := row.member.Stats
		// Every total in a block shares one observation time. The conflict
		// predicate checks the locked row so an incomplete block can neither
		// erase a count nor advance its clock. Membership is still refreshed.
		batch.Queue(`
INSERT INTO player_season_stat (
  competition_id, season_id, player_id, team_id, appearances, sub_ins,
  goals, assists, shots, shots_on_target, offsides, fouls_committed,
  fouls_suffered, own_goals, yellow_cards, red_cards, saves,
  goals_conceded, shots_faced, source, observed_at
) VALUES (
  $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,clock_timestamp()
)
ON CONFLICT (competition_id, season_id, player_id) DO UPDATE SET
  team_id         = EXCLUDED.team_id,
  appearances     = EXCLUDED.appearances,
  sub_ins         = EXCLUDED.sub_ins,
  goals           = EXCLUDED.goals,
  assists         = EXCLUDED.assists,
  shots           = EXCLUDED.shots,
  shots_on_target = EXCLUDED.shots_on_target,
  offsides        = EXCLUDED.offsides,
  fouls_committed = EXCLUDED.fouls_committed,
  fouls_suffered  = EXCLUDED.fouls_suffered,
  own_goals       = EXCLUDED.own_goals,
  yellow_cards    = EXCLUDED.yellow_cards,
  red_cards       = EXCLUDED.red_cards,
  saves           = EXCLUDED.saves,
  goals_conceded  = EXCLUDED.goals_conceded,
  shots_faced     = EXCLUDED.shots_faced,
  source          = EXCLUDED.source,
  observed_at     = clock_timestamp(),
  updated_at      = now()
WHERE player_season_stat.team_id IS DISTINCT FROM EXCLUDED.team_id
   OR player_season_stat.source IS DISTINCT FROM EXCLUDED.source
   OR COALESCE(cardinality($21::text[]), 0) = 0
   OR NOT (jsonb_strip_nulls(to_jsonb(player_season_stat)) ?| $21::text[])`,
			competitionID, seasonID, row.playerID, teamID,
			stats.Appearances, stats.SubIns, stats.Goals, stats.Assists,
			stats.Shots, stats.ShotsOnTarget, stats.Offsides,
			stats.FoulsCommitted, stats.FoulsSuffered, stats.OwnGoals,
			stats.YellowCards, stats.RedCards, stats.Saves,
			stats.GoalsConceded, stats.ShotsFaced, source, stats.OmittedMeasurements,
		)
	}
	if err := tx.SendBatch(opCtx, batch).Close(); err != nil {
		return observationFailure(err)
	}

	if _, err := tx.Exec(opCtx, `
DELETE FROM squad_membership
WHERE competition_id=$1 AND season_id=$2 AND team_id=$3
  AND NOT (player_id = ANY($4))`,
		competitionID, seasonID, teamID, keep,
	); err != nil {
		return fmt.Errorf("prune squad membership: %w", err)
	}
	return recordResourceObservation(opCtx, tx, competitionID, seasonID, source, "squad", teamID, len(resolved), editionVerified...)
}

// SetTeamRosterIdentity records a club's primary colour and location label,
// captured from the roster payload the squad refresh already fetches.
//
// Deliberately not folded into ReplaceSquad: both are club identity, not
// squad membership, and the squad refresh writes them first so they survive
// a squad write being rejected for shrinking too far. An empty value is a no-op rather than an error -- a club
// whose colour or location the provider omits is not a failure, and blanking
// a value we already hold would lose good data to a bad response.
func (s *Store) SetTeamRosterIdentity(ctx context.Context, teamID, colour, location string) error {
	if teamID == "" || (colour == "" && location == "") {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
UPDATE team
   SET color      = COALESCE(NULLIF($2, ''), color),
       location   = COALESCE(NULLIF($3, ''), location),
       updated_at = now()
 WHERE id = $1
   AND (color IS DISTINCT FROM COALESCE(NULLIF($2, ''), color)
        OR location IS DISTINCT FROM COALESCE(NULLIF($3, ''), location))`, teamID, colour, location)
	if err != nil {
		return fmt.Errorf("set team roster identity: %w", err)
	}
	return nil
}
