import { getManiaAccuracyFromCounts, getManiaGradeFromAccuracy, getModAcronyms, getScoreSpeedBucket } from "./score";
import type { LivePlayerActivityMap, LivePlayerDanCourseEvidence, TrackedRowPlay } from "./live-backend";
import type { OsuMod, OsuScore } from "./types";

/** Who the profile belongs to, which is who every tracked play on it is by. */
export interface TrackedPlayViewer {
  id: number;
  username: string;
  avatar_url: string;
  country_code: string;
}

/**
 * A tracked play, shaped as the score object the details card reads.
 *
 * Nothing here is fetched: the day-best row is the whole source, so the card
 * opens instantly and costs no osu! call. What the row never stored is left
 * *absent* rather than zeroed, because every cell on that card tests for null
 * to decide between a number and a dash - a filled-in 0 would read as a real
 * measurement of nothing.
 *
 * Stars and BPM are the map's at 1.0x, so a rate-modded play drops them: they
 * would describe a chart nobody played.
 */
/**
 * The grade the row kept, or the one its accuracy earns.
 *
 * Rows written before the grade column existed (and dan-course runs read out
 * of the archive) carry no grade, and every mania grade is a function of
 * accuracy, so it is derived rather than defaulted - a 96% run reading as a D
 * is worse than no grade at all. The play's own accuracy is preferred because
 * it is the number the card shows next to the grade.
 */
export function getTrackedPlayRank(play: TrackedRowPlay): string {
  if (play.rank) return play.rank;
  const accuracy = play.accuracy
    ?? (play.statistics ? getManiaAccuracyFromCounts(play.statistics, play.isLazer ?? play.legacyScoreId == null) : 0);
  return getManiaGradeFromAccuracy(accuracy, play.mods, play.statistics) ?? "D";
}

export function buildTrackedPlayScore(play: TrackedRowPlay, viewer: TrackedPlayViewer): OsuScore {
  const rateModded = getScoreSpeedBucket(play.mods) !== "normal";
  const playedAt = play.playedAt ?? undefined;
  return {
    // The solo id is the one both /replay and osu!'s own /scores/{id} take, so
    // it stays the id even for a stable play; legacy_score_id is what marks
    // that play as stable rather than lazer.
    id: play.soloScoreId ?? 0,
    legacy_score_id: play.legacyScoreId,
    /* The stable tell the ids cannot give: osu! answers a stable run on an
       unranked map with legacy_score_id 0, which arrives here as null and
       would read as lazer. A stable play's displayed total IS its legacy
       total, so saying so is what marks the client. */
    legacy_total_score: play.isLazer === false ? play.totalScore ?? undefined : undefined,
    type: "solo_score",
    user_id: viewer.id,
    user: viewer,
    accuracy: play.accuracy ?? 0,
    mode: "mania",
    ruleset_id: 3,
    beatmap_id: play.beatmapId,
    mods: play.mods.map((acronym) => ({ acronym })),
    max_combo: play.maxCombo ?? 0,
    total_score: play.totalScore ?? undefined,
    passed: true,
    rank: getTrackedPlayRank(play),
    statistics: play.statistics ?? {},
    pp: play.pp,
    has_replay: play.hasReplay === true,
    created_at: playedAt,
    ended_at: playedAt,
    beatmap: {
      id: play.beatmapId,
      beatmapset_id: play.beatmapsetId ?? undefined,
      mode: "mania",
      convert: false,
      cs: play.keyCount,
      version: play.version ?? undefined,
      difficulty_rating: rateModded ? undefined : play.stars ?? undefined,
      bpm: rateModded ? undefined : play.bpm ?? undefined,
    },
    beatmapset: {
      id: play.beatmapsetId ?? undefined,
      title: play.title ?? undefined,
      artist: play.artist ?? undefined,
      creator: play.creator ?? undefined,
      covers: play.beatmapsetId ? { "cover@2x": `/api/background?beatmapsetId=${play.beatmapsetId}` } : {},
    },
    // Absent fields are absent on purpose (see above), which no full OsuScore
    // shape can express.
  } as unknown as OsuScore;
}

/** A verified dan course or practice-chart run, as the same score card. */
export function buildCourseClearScore(course: LivePlayerDanCourseEvidence, keyCount: number, viewer: TrackedPlayViewer): OsuScore {
  const score = buildTrackedPlayScore({
    beatmapId: course.beatmapId,
    keyCount,
    // A dan course is loved or graveyard, so the run is worth no pp;
    // the card reads it as a tracked play, which is what it is.
    pp: 0,
    beatmapsetId: course.beatmapsetId,
    title: course.title,
    artist: course.artist,
    version: course.version,
    // The card is a score card, so it shows the accuracy the player's
    // own client did. The ladder's number is the window's business.
    accuracy: course.displayedAccuracy ?? course.accuracy,
    rank: course.rank,
    mods: course.mods,
    playedAt: course.playedAt,
    maxCombo: course.maxCombo,
    hasReplay: course.hasReplay,
    soloScoreId: course.soloScoreId,
    totalScore: course.totalScore,
    legacyScoreId: course.legacyScoreId,
    isLazer: course.isLazer,
    statistics: course.statistics,
    creator: null,
    stars: null,
    bpm: null,
  }, viewer);
  // A lazer custom speed goes back on its rate mod, so the badge reads 1.10x rather than a bare DT.
  const modRate = course.modRate;
  if (modRate != null) {
    score.mods = course.mods.map((acronym): OsuMod => ["DT", "NC", "HT", "DC"].includes(acronym)
      ? { acronym, settings: { speed_change: modRate } }
      : { acronym });
  }
  // A run sent through an app opens as that import, its replay included when public.
  return course.companella ? { ...score, companella: course.companella } as OsuScore : score;
}

/** An Activity day's map, as the card for that day's best play on it. Null
 *  when the day kept no play to open. */
export function buildActivityMapScore(map: LivePlayerActivityMap, viewer: TrackedPlayViewer): OsuScore | null {
  const play = map.play;
  if (!play) return null;
  const mods = map.mods ?? [];
  const score = buildTrackedPlayScore({
    beatmapId: map.beatmapId,
    keyCount: map.keyCount ?? 0,
    pp: map.pp ?? 0,
    beatmapsetId: map.beatmapsetId,
    title: map.title,
    artist: map.artist,
    version: map.version,
    accuracy: map.accuracy,
    rank: map.rank,
    mods: getModAcronyms(mods),
    playedAt: play.playedAt,
    maxCombo: play.maxCombo,
    hasReplay: play.hasReplay,
    soloScoreId: play.soloScoreId,
    totalScore: play.totalScore,
    legacyScoreId: play.legacyScoreId,
    isLazer: play.isLazer,
    statistics: play.statistics,
    creator: null,
    stars: null,
    bpm: null,
  }, viewer);
  // The stored mods keep a lazer custom speed, so the badge reads 1.10x rather than a bare DT.
  score.mods = mods;
  // An unranked map's play is worth no pp, which the card shows as a dash.
  score.pp = map.pp;
  return play.companella ? { ...score, companella: play.companella } as OsuScore : score;
}
