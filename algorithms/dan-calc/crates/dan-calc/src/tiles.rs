//! The skill tiles a chart files under, as the site's /maps shows them: the
//! rice dan tiles (`chartDanTiles` in player-skills.ts) on a chart whose dan is
//! rice, its LN skillset tags on a chart whose dan is LN.
//!
//! A rice chart's facts (pattern tags, clusters, motion, length) are read at
//! 1.0x and its MSD vector at the rate, the way a clear at that rate files.

use chart_pipeline::json::Js;
use chart_pipeline::lean::Lean;

pub(crate) const LN_SKILLSET_TAGS: [&str; 8] = ["lnhybrid", "lntechnical", "lnwalls", "lnspeed", "lngeneral", "lnrelease", "lninverse", "lntech"];

const SKILL_RATING_SKILLSETS: [&str; 8] = ["Overall", "Stream", "Jumpstream", "Handstream", "Stamina", "JackSpeed", "Chordjack", "Technical"];

const PATTERN_TAG_MIN_SCORE: f64 = 0.5;
const CHORDJACK_TAG_MIN_SCORE: f64 = 0.8;
const DELAY_TAG_MIN_SCORE: f64 = 0.25;
const JACK_TECH_VETO_MIN_SCORE: f64 = 0.8;
const CLUSTER_SHARE_MIN: f64 = 0.4;

// ---- reading the lean classification the way the stored JSON reads

fn get<'a>(v: &'a Js, key: &str) -> &'a Js {
    match v {
        Js::Obj(o) => o.get(key).unwrap_or(&Js::Undefined),
        _ => &Js::Undefined,
    }
}

/// JSON text writes a non-finite number as null.
fn nullish(v: &Js) -> bool {
    match v {
        Js::Undefined | Js::Null => true,
        Js::Num(x) => !x.is_finite(),
        _ => false,
    }
}

/// `Number(v)` on the value as JSON would carry it.
fn to_number(v: &Js) -> f64 {
    match v {
        Js::Undefined => f64::NAN,
        Js::Null => 0.0,
        Js::Num(x) => {
            if x.is_finite() {
                *x
            } else {
                0.0
            }
        }
        Js::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Js::Str(s) => {
            let t = jsmath::js_trim(s);
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Js::Arr(_) | Js::Obj(_) => f64::NAN,
    }
}

fn finite(v: &Js) -> Option<f64> {
    match v {
        Js::Num(x) if x.is_finite() => Some(*x),
        _ => None,
    }
}

fn to_js_string(v: &Js) -> String {
    match v {
        Js::Str(s) => s.clone(),
        Js::Num(x) if x.is_finite() => jsmath::number_to_string(*x),
        Js::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

fn text(v: &Js) -> String {
    if nullish(v) {
        String::new()
    } else {
        to_js_string(v)
    }
}

fn list(v: &Js) -> &[Js] {
    match v {
        Js::Arr(items) => items.as_slice(),
        _ => &[],
    }
}

fn ci_contains(haystack: &str, needle: &str) -> bool {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    h.len() >= n.len() && h.windows(n.len()).any(|w| w.eq_ignore_ascii_case(n))
}

// ---- MSD vectors

/// An MSD vector by skillset name; a missing or non-finite value is None.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Values(Vec<(String, Option<f64>)>);

impl Values {
    pub(crate) fn from_pairs(pairs: &[(String, f64)]) -> Values {
        Values(pairs.iter().map(|(k, v)| (k.clone(), v.is_finite().then_some(*v))).collect())
    }

    fn get(&self, key: &str) -> Option<f64> {
        self.0.iter().find(|(k, _)| k == key).and_then(|(_, v)| *v)
    }

    fn num_or_zero(&self, key: &str) -> f64 {
        self.get(key).unwrap_or(0.0)
    }
}

fn num(values: Option<&Values>, key: &str) -> f64 {
    values.map_or(0.0, |v| v.num_or_zero(key))
}

fn dominant_skillset(values: Option<&Values>) -> Option<&'static str> {
    let mut best = None;
    let mut best_value = 0.0;
    for skillset in SKILL_RATING_SKILLSETS {
        if skillset == "Overall" {
            continue;
        }
        let value = num(values, skillset);
        if value.is_finite() && value > best_value {
            best = Some(skillset);
            best_value = value;
        }
    }
    best
}

fn pick_skillsets(values: Option<&Values>, keep: &[&str]) -> Values {
    let mut picked = Values::default();
    for skillset in keep {
        let value = num(values, skillset);
        if value.is_finite() && value > 0.0 {
            picked.0.push((skillset.to_string(), Some(value)));
        }
    }
    picked
}

const RICE_MSD_SKILLSETS: [&str; 5] = ["Stream", "Jumpstream", "JackSpeed", "Chordjack", "Technical"];
const BASE_MSD_SKILLSETS: [&str; 6] = ["Stream", "Jumpstream", "Handstream", "JackSpeed", "Chordjack", "Technical"];

fn has_handstream_endurance(values: Option<&Values>) -> bool {
    dominant_skillset(values) == Some("Stamina") && dominant_skillset(Some(&pick_skillsets(values, &BASE_MSD_SKILLSETS))) == Some("Handstream")
}

// ---- chart facts

#[derive(Clone, Copy, Debug, PartialEq)]
struct Motion {
    same_hand: f64,
    mini_jack: f64,
    anchor: f64,
    cross_hand_trill: f64,
    roll4: f64,
}

/// What the tile rules read about a chart (`ChartSkillInfo`).
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct ChartFacts {
    key_count: f64,
    reads_ln: bool,
    patterns: Vec<String>,
    pattern_scores: Vec<(String, f64)>,
    jack_demand: bool,
    jack_share: Option<f64>,
    stream_share: Option<f64>,
    tech_category: Option<bool>,
    rice_tiles: Option<Vec<String>>,
    cluster_trill: Option<bool>,
    handstream_cluster: Option<bool>,
    cluster_bpm: Option<f64>,
    jumpstream_cluster: Option<bool>,
    handstream_endurance: bool,
    msd_values: Option<Values>,
    tech_score: f64,
    chordjack_score: f64,
    motion: Option<Motion>,
    length_seconds: Option<f64>,
}

/// The tiles of one chart, kept so the rice tiles can be filed again from
/// another MSD vector.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum TileChart {
    /// Neither side has tiles on this chart.
    None,
    Ln(Vec<String>),
    Rice { facts: Box<ChartFacts>, rate: f64 },
}

fn uses_pattern_skill_axes(key_count: f64) -> bool {
    key_count == 6.0 || key_count == 7.0 || key_count == 8.0
}

fn is_ln_pattern_id(id: &str) -> bool {
    id == "ln" || LN_SKILLSET_TAGS.contains(&id)
}

fn pattern_tag_min_score(id: &str) -> f64 {
    match id {
        "chordjack" => CHORDJACK_TAG_MIN_SCORE,
        "delay" => DELAY_TAG_MIN_SCORE,
        _ => PATTERN_TAG_MIN_SCORE,
    }
}

fn chart_is_jack(key_count: Option<f64>, chordjack_score: f64, jack_score: f64, jack_share: Option<f64>) -> bool {
    match key_count {
        Some(k) if uses_pattern_skill_axes(k) => {}
        _ => return chordjack_score >= CHORDJACK_TAG_MIN_SCORE,
    }
    if jack_score >= PATTERN_TAG_MIN_SCORE {
        return true;
    }
    match jack_share {
        Some(share) => share >= CLUSTER_SHARE_MIN,
        None => chordjack_score >= CHORDJACK_TAG_MIN_SCORE,
    }
}

fn jack_vetoes_tech(key_count: Option<f64>, chordjack_score: f64, jack_score: f64, jack_share: Option<f64>) -> bool {
    match key_count {
        Some(k) if uses_pattern_skill_axes(k) => {}
        _ => return chordjack_score >= CHORDJACK_TAG_MIN_SCORE,
    }
    if jack_score >= JACK_TECH_VETO_MIN_SCORE {
        return true;
    }
    match jack_share {
        Some(share) => share >= CLUSTER_SHARE_MIN,
        None => chordjack_score >= CHORDJACK_TAG_MIN_SCORE,
    }
}

fn chart_is_tech(key_count: Option<f64>, tech_score: f64, vetoes_tech: bool, tech_category: Option<bool>, chart_reads_ln: bool) -> bool {
    let by_score = tech_score >= PATTERN_TAG_MIN_SCORE && !vetoes_tech;
    match key_count {
        Some(k) if uses_pattern_skill_axes(k) && !chart_reads_ln => tech_category.unwrap_or(by_score),
        _ => by_score,
    }
}

fn chart_is_chordstream(key_count: Option<f64>, chordstream_score: f64, chordstream_share: Option<f64>) -> bool {
    if chordstream_score < PATTERN_TAG_MIN_SCORE {
        return false;
    }
    match key_count {
        Some(k) if uses_pattern_skill_axes(k) => chordstream_share.map_or(true, |share| share >= CLUSTER_SHARE_MIN),
        _ => true,
    }
}

fn weighted_mean_cluster_bpm(clusters: &Js) -> Option<f64> {
    let Js::Arr(items) = clusters else { return None };
    let mut weight = 0.0;
    let mut weighted = 0.0;
    for cluster in items {
        let importance = to_number(get(cluster, "importance"));
        let bpm = to_number(get(cluster, "bpm"));
        if !importance.is_finite() || importance <= 0.0 || !bpm.is_finite() || bpm <= 0.0 {
            continue;
        }
        weight += importance;
        weighted += importance * bpm;
    }
    (weight > 0.0).then(|| weighted / weight)
}

const FAST_TECH_MIN_CLUSTER_BPM: f64 = 165.0;
const TECH_FLOW_MIN_ROLL_SHARE: f64 = 0.04;
const DUMP_MAX_MINIJACK_SHARE: f64 = 0.009;

fn reads_as_flow(cluster_bpm: Option<f64>, roll_share: Option<f64>) -> bool {
    cluster_bpm.map_or(false, |bpm| bpm >= FAST_TECH_MIN_CLUSTER_BPM) || roll_share.map_or(false, |share| share >= TECH_FLOW_MIN_ROLL_SHARE)
}

fn only_reason(verdict: &Js, reason: &str) -> bool {
    let reasons = get(verdict, "reasons");
    matches!(reasons, Js::Arr(items) if items.len() == 1 && matches!(&items[0], Js::Str(s) if s == reason))
}

fn jack_demand_stands(verdict: &Js, cluster_category: Option<&str>, clusters: &Js, mini_jack_share: &Js, roll_share: &Js) -> bool {
    if !matches!(get(verdict, "detected"), Js::Bool(true)) {
        return false;
    }
    let roll = if nullish(roll_share) { None } else { Some(to_number(roll_share)) };
    if only_reason(verdict, "jack_through_chords") {
        return !reads_as_flow(weighted_mean_cluster_bpm(clusters), roll);
    }
    if !only_reason(verdict, "jack_cluster_corroborated") {
        return true;
    }
    let Some(category) = cluster_category else { return true };
    if !ci_contains(category, "tech") || ci_contains(category, "jack") || ci_contains(category, "quad") {
        return true;
    }
    if !reads_as_flow(weighted_mean_cluster_bpm(clusters), roll) {
        return true;
    }
    match finite(mini_jack_share) {
        Some(share) if share < DUMP_MAX_MINIJACK_SHARE => {}
        _ => return true,
    }
    list(clusters).iter().any(|cluster| {
        matches!(get(cluster, "pattern"), Js::Str(p) if p == "Jacks")
            && matches!(get(cluster, "label"), Js::Str(l) if ci_contains(l, "chordjack") || ci_contains(l, "quad"))
            && finite(get(cluster, "importance")).map_or(false, |n| n > 0.0)
    })
}

fn cluster_share(parsed: &Js, needle: &str) -> Option<f64> {
    let mut total = 0.0f64;
    let mut matched = 0.0f64;
    for cluster in list(get(parsed, "clusters")) {
        let importance = to_number(get(cluster, "importance"));
        if !importance.is_finite() || importance <= 0.0 {
            continue;
        }
        total += importance;
        if ci_contains(&text(get(cluster, "pattern")), needle) {
            matched += importance;
        }
    }
    (total > 0.0).then(|| matched / total)
}

fn read_share(v: &Js) -> Option<f64> {
    if nullish(v) {
        return None;
    }
    let share = to_number(v);
    share.is_finite().then(|| jsmath::max(0.0, jsmath::min(1.0, share)))
}

fn read_motion_features(v: &Js) -> Option<Motion> {
    let Js::Obj(_) = v else { return None };
    let keys = ["sameHand", "miniJack", "anchor", "oneHandTrill", "crossHandTrill", "roll4", "rhythmBreak", "chordSwing", "densitySwing"];
    let mut read = [0.0f64; 9];
    for (i, key) in keys.iter().enumerate() {
        let share = to_number(get(v, key));
        if !share.is_finite() {
            return None;
        }
        read[i] = if *key == "densitySwing" { jsmath::max(0.0, share) } else { jsmath::min(1.0, jsmath::max(0.0, share)) };
    }
    Some(Motion { same_hand: read[0], mini_jack: read[1], anchor: read[2], cross_hand_trill: read[4], roll4: read[5] })
}

// ---- 7K rice tiles (`riceTiles7k`)

const RICE_TILE_JACK_SHARE: f64 = 0.5;
const RICE_TILE_HYBRID_JACK_SHARE: f64 = 0.4;
const RICE_TILE_DELAY_SCORE: f64 = 0.9;
const RICE_TILE_SINGLE_STREAM_SHARE: f64 = 0.4;
const RICE_TILE_TECH_LABEL_MAX_DENSE: f64 = 0.9;
const RICE_TILE_MIXED_SHARE: f64 = 0.25;
const RICE_TILE_MIXED_MAX_DENSE: f64 = 0.5;
const RICE_TILE_SPEED_TWO_BACK: f64 = 0.15;
const RICE_TILE_DELAY_SPEED_TWO_BACK: f64 = 0.2;
const RICE_TILE_DELAY_SHARED_TWO_BACK: f64 = 0.3;
const RICE_TILE_TECH_TWO_BACK: f64 = 0.25;
const RICE_TILE_TECH_SECTIONS: f64 = 0.3;
const RICE_TILE_SPEED_MAX_TECH_SECTIONS: f64 = 0.4;
const RICE_TILE_REPEATING_DELAY_SCORE: f64 = 0.7;
const RICE_TILE_DELAY_JACK_SCORE: f64 = 0.7;
const RICE_TILE_DELAY_JACK_SHARE: f64 = 0.3;
const RICE_TILE_STREAM_TWO_BACK: f64 = 0.3;
const RICE_TILE_LIGHT_MAX_TECH_SECTIONS: f64 = 0.25;
const RICE_TILE_LIGHT_TECH_MIXED_SHARE: f64 = 0.45;
const RICE_TILE_LIGHT_JACK_SHARE: f64 = 0.15;
const RICE_TILE_LIGHT_JACK_SCORE: f64 = 0.5;
const RICE_TILE_STREAM_JACK_SHARE: f64 = 0.2;
const RICE_TILE_SPEED_PEAK: f64 = 0.2;
const RICE_TILE_ROLL_SECTIONS: f64 = 2.0;
const RICE_TILE_ROLL_PEAK: f64 = 0.75;
const RICE_TILE_JACK_HEADLINE_SCORE: f64 = 0.9;
const RICE_TILE_REPEATING_MOTIF: f64 = 0.3;
const RICE_TILE_RICE_SHARE_MAX_LN: f64 = 0.5;
const RICE_TILE_RICE_MIN_SHARE: f64 = 0.3;
const RICE_TILE_DENSE_SHARE: f64 = 0.5;
const RICE_TILE_CHORDSTREAM_SHARE: f64 = 0.85;
const RICE_TILE_DENSE_TECH_TWO_BACK: f64 = 0.2;
const RICE_TILE_DENSE_TECH_SECTIONS: f64 = 0.5;
const RICE_TILE_BURST_SHARE: f64 = 0.25;
const RICE_TILE_BURST_JACK_SHARE: f64 = 0.1;
const RICE_TILE_LIGHT_RUN_SHARE: f64 = 0.25;
const RICE_TILE_LIGHT_RUN_MAX_TWO_BACK: f64 = 0.35;
const RICE_TILE_PRISM_TECH_LEAD: f64 = 2.0;

struct RiceScores {
    delay: f64,
    bracket: f64,
    jack: f64,
}

fn rice_tiles_with_prism_7k(key_count: Option<f64>, parsed: &Js, category: Option<&str>, scores: &RiceScores, prism_values: Option<&Values>) -> Option<Vec<String>> {
    let tiles = rice_tiles_7k_with(key_count, parsed, category, scores, true);
    if tiles.as_ref().and_then(|t| t.first()).map(String::as_str) != Some("stream") || !prism_tech_leads(prism_values) {
        return tiles;
    }
    rice_tiles_7k_with(key_count, parsed, category, scores, false)
}

fn prism_tech_leads(values: Option<&Values>) -> bool {
    let get = |key: &str| values.and_then(|v| v.get(key)).unwrap_or(f64::NAN);
    let technical = get("Technical");
    technical - get("Jumpstream") >= RICE_TILE_PRISM_TECH_LEAD && technical >= get("Chordjack") && technical >= get("Speed")
}

fn rice_tiles_7k_with(key_count: Option<f64>, parsed: &Js, category: Option<&str>, scores: &RiceScores, light_exception: bool) -> Option<Vec<String>> {
    let tiles = rice_shape_tiles_7k(key_count, parsed, category, scores, light_exception)?;
    if tiles.len() != 1 {
        return Some(tiles);
    }
    let shape = get(parsed, "riceShape");
    if tiles[0] == "stream" && finite(get(shape, "speedPeak")).map_or(false, |n| n >= RICE_TILE_SPEED_PEAK) {
        return Some(vec!["stream".into(), "speed".into()]);
    }
    if tiles[0] == "tech" && finite(get(shape, "rollSections")).map_or(false, |n| n >= RICE_TILE_ROLL_SECTIONS) {
        return Some(vec!["tech".into(), "speed".into()]);
    }
    Some(tiles)
}

fn rice_shape_tiles_7k(key_count: Option<f64>, parsed: &Js, category: Option<&str>, scores: &RiceScores, light_exception: bool) -> Option<Vec<String>> {
    if key_count != Some(7.0) {
        return None;
    }
    let (delay_score, bracket_score, jack_score) = (scores.delay, scores.bracket, scores.jack);
    let weight = |items: &[&Js]| {
        items.iter().fold(0.0f64, |sum, cluster| {
            let importance = to_number(get(cluster, "importance"));
            if importance.is_finite() && importance > 0.0 {
                sum + importance
            } else {
                sum
            }
        })
    };
    let all: Vec<&Js> = list(get(parsed, "clusters")).iter().collect();
    let rice: Vec<&Js> = all
        .iter()
        .copied()
        .filter(|cluster| {
            let pattern = text(get(cluster, "pattern"));
            ["chordstream", "stream", "jack", "jacks"].iter().any(|name| pattern.eq_ignore_ascii_case(name))
        })
        .collect();
    let ln_ratio = to_number(get(parsed, "lnRatio"));
    let rice_weight = weight(&rice);
    let use_rice = rice_weight > 0.0 && rice_weight >= RICE_TILE_RICE_MIN_SHARE * weight(&all) && !(ln_ratio >= RICE_TILE_RICE_SHARE_MAX_LN);
    let clusters: Vec<&Js> = if use_rice { rice } else { all };
    let (mut total, mut jack, mut single_stream, mut mixed, mut dense, mut chordstream) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for cluster in clusters {
        let importance = to_number(get(cluster, "importance"));
        if !importance.is_finite() || importance <= 0.0 {
            continue;
        }
        total += importance;
        let pattern = text(get(cluster, "pattern"));
        if ci_contains(&pattern, "jack") {
            jack += importance;
        }
        if pattern.eq_ignore_ascii_case("stream") {
            single_stream += importance;
        }
        if ci_contains(&pattern, "chordstream") {
            chordstream += importance;
        }
        if matches!(get(cluster, "mixed"), Js::Bool(true)) {
            mixed += importance;
        }
        if ci_contains(&text(get(cluster, "label")), "dense") {
            dense += importance;
        }
    }
    let category = category?;
    if total <= 0.0 {
        return None;
    }
    let (jack, single_stream, mixed, dense, chordstream) = (jack / total, single_stream / total, mixed / total, dense / total, chordstream / total);
    let shape = get(parsed, "riceShape");
    let shape_num = |key: &str| finite(get(shape, key));
    let two_back = shape_num("twoBack");
    let tech_sections = shape_num("techSections");
    let motif_repeat = shape_num("motifRepeat");
    let delay = delay_score >= RICE_TILE_DELAY_SCORE;
    let jack_headline = ci_contains(category, "jack")
        && (!ci_contains(category, "tech") || jack >= RICE_TILE_HYBRID_JACK_SHARE || jack_score >= RICE_TILE_JACK_HEADLINE_SCORE);
    let roll_peak = delay && shape_num("speedPeak").unwrap_or(0.0) >= RICE_TILE_ROLL_PEAK;
    let fast_rolls = shape_num("rollSections").unwrap_or(0.0) >= RICE_TILE_ROLL_SECTIONS;
    let dense_chart = dense >= RICE_TILE_DENSE_SHARE || chordstream >= RICE_TILE_CHORDSTREAM_SHARE;
    let dense_headline = ci_contains(category, "dense chordstream");
    let light_headline = light_exception && !dense_headline && ci_contains(category, "chordstream") && tech_sections.unwrap_or(0.0) < RICE_TILE_LIGHT_MAX_TECH_SECTIONS;
    let tiles: &[&str] = if (jack_headline || jack >= RICE_TILE_JACK_SHARE) && roll_peak && fast_rolls {
        &["speed"]
    } else if (jack_headline || jack >= RICE_TILE_JACK_SHARE) && roll_peak && ci_contains(category, "tech") {
        &["tech"]
    } else if jack_headline || jack >= RICE_TILE_JACK_SHARE {
        &["jack"]
    } else if match two_back {
        None => delay || single_stream >= RICE_TILE_SINGLE_STREAM_SHARE,
        Some(t) => (t < RICE_TILE_SPEED_TWO_BACK && tech_sections.unwrap_or(0.0) < RICE_TILE_SPEED_MAX_TECH_SECTIONS) || (delay && t < RICE_TILE_DELAY_SPEED_TWO_BACK),
    } {
        &["speed"]
    } else if two_back.is_some() && delay_score >= RICE_TILE_REPEATING_DELAY_SCORE && motif_repeat.unwrap_or(0.0) >= RICE_TILE_REPEATING_MOTIF {
        &["speed"]
    } else if delay && two_back.map_or(false, |t| t < RICE_TILE_DELAY_SHARED_TWO_BACK) {
        &["tech", "speed"]
    } else if delay_score >= RICE_TILE_DELAY_JACK_SCORE && jack >= RICE_TILE_DELAY_JACK_SHARE {
        &["speed", "jack"]
    } else if jack < RICE_TILE_HYBRID_JACK_SHARE
        && !ci_contains(category, "tech")
        && (dense_headline || light_headline)
        && mixed >= RICE_TILE_MIXED_SHARE
        && dense < RICE_TILE_MIXED_MAX_DENSE
        && two_back.map_or(false, |t| t >= RICE_TILE_STREAM_TWO_BACK)
    {
        let jacked = jack >= RICE_TILE_STREAM_JACK_SHARE || (light_headline && jack >= RICE_TILE_LIGHT_JACK_SHARE && jack_score >= RICE_TILE_LIGHT_JACK_SCORE);
        if light_headline && mixed >= RICE_TILE_LIGHT_TECH_MIXED_SHARE {
            &["tech", "stream"]
        } else if light_headline && !jacked && single_stream >= RICE_TILE_LIGHT_RUN_SHARE && two_back.map_or(false, |t| t < RICE_TILE_LIGHT_RUN_MAX_TWO_BACK) {
            &["tech"]
        } else if jacked {
            &["stream", "jack"]
        } else {
            &["stream"]
        }
    } else if jack >= RICE_TILE_HYBRID_JACK_SHARE
        || (ci_contains(category, "tech") && dense < RICE_TILE_TECH_LABEL_MAX_DENSE)
        || (mixed >= RICE_TILE_MIXED_SHARE && dense < RICE_TILE_MIXED_MAX_DENSE)
        || two_back.map_or(false, |t| t < if dense_chart { RICE_TILE_DENSE_TECH_TWO_BACK } else { RICE_TILE_TECH_TWO_BACK })
        || tech_sections.map_or(false, |t| t >= if dense_chart { RICE_TILE_DENSE_TECH_SECTIONS } else { RICE_TILE_TECH_SECTIONS })
        || (mixed >= RICE_TILE_MIXED_SHARE && single_stream >= RICE_TILE_BURST_SHARE && jack >= RICE_TILE_BURST_JACK_SHARE)
    {
        &["tech"]
    } else if chordstream >= CLUSTER_SHARE_MIN || bracket_score >= PATTERN_TAG_MIN_SCORE {
        &["stream"]
    } else {
        &["tech"]
    };
    Some(tiles.iter().map(|t| t.to_string()).collect())
}

/// `chartSkillInfoFromAnalysisRow` over the 1.0x classification and MSD, for
/// the fields the tile rules read.
fn chart_facts(parsed: &Js, msd: Option<&Values>, length_seconds: Option<f64>) -> ChartFacts {
    let mut pattern_scores: Vec<(String, f64)> = Vec::new();
    for hit in list(get(parsed, "patterns")) {
        let id = text(get(hit, "id"));
        if id.is_empty() {
            continue;
        }
        let raw_score = get(hit, "score");
        let score = if nullish(raw_score) { 0.0 } else { to_number(raw_score) };
        match pattern_scores.iter_mut().find(|(k, _)| *k == id) {
            Some(slot) => slot.1 = jsmath::max(slot.1, score),
            None => pattern_scores.push((id, score)),
        }
    }
    let raw_key_count = to_number(get(parsed, "keyCount"));
    let key_count = (raw_key_count.is_finite() && raw_key_count > 0.0).then_some(raw_key_count);
    let score_of = |id: &str| pattern_scores.iter().find(|(k, _)| k == id).map_or(0.0, |(_, s)| *s);
    let chordjack_score = score_of("chordjack");
    let jack_score = score_of("jack");
    let jack_share = cluster_share(parsed, "jack");
    let is_jack = chart_is_jack(key_count, chordjack_score, jack_score, jack_share);
    let vetoes_tech = jack_vetoes_tech(key_count, chordjack_score, jack_score, jack_share);
    let raw_ln_ratio = to_number(get(parsed, "lnRatio"));
    let ln_ratio = raw_ln_ratio.is_finite().then(|| jsmath::max(0.0, jsmath::min(1.0, raw_ln_ratio)));
    let ln_effective_ratio = read_share(get(parsed, "lnEffectiveRatio"));
    let chart_reads_ln = dan_core::ln_effective::chart_is_ln(key_count, ln_ratio, ln_effective_ratio) == Some(true);
    let category = match get(parsed, "clusterCategory") {
        Js::Str(s) if !jsmath::js_trim(s).is_empty() => Some(s.clone()),
        _ => None,
    };
    let tech_category = category.as_deref().map(|c| ci_contains(c, "tech"));
    let is_tech = chart_is_tech(key_count, score_of("tech"), vetoes_tech, tech_category, chart_reads_ln);
    let is_chordstream = chart_is_chordstream(key_count, score_of("chordstream"), cluster_share(parsed, "chordstream"));
    let mut patterns: Vec<String> = pattern_scores
        .iter()
        .filter(|(id, score)| match id.as_str() {
            "tech" => is_tech,
            "chordstream" => is_chordstream,
            _ => *score >= pattern_tag_min_score(id) && !(is_ln_pattern_id(id) && !chart_reads_ln),
        })
        .map(|(id, _)| id.clone())
        .collect();
    if is_tech && !patterns.iter().any(|p| p == "tech") {
        patterns.push("tech".into());
    }
    if key_count.map_or(false, uses_pattern_skill_axes) && is_jack && !patterns.iter().any(|p| p == "jack") {
        patterns.push("jack".into());
    }
    let four_key_rice = key_count == Some(4.0) && !chart_reads_ln;
    let prism_values = if key_count == Some(7.0) { msd } else { None };
    let scores = RiceScores { delay: score_of("delay"), bracket: score_of("bracket"), jack: jack_score };
    let motion = get(parsed, "motion");
    ChartFacts {
        key_count: key_count.unwrap_or(0.0),
        reads_ln: chart_reads_ln,
        jack_demand: jack_demand_stands(get(parsed, "jackDemand"), category.as_deref(), get(parsed, "clusters"), get(motion, "miniJack"), get(motion, "roll4")),
        jack_share,
        stream_share: cluster_share(parsed, "stream"),
        tech_category,
        rice_tiles: rice_tiles_with_prism_7k(key_count, parsed, category.as_deref(), &scores, prism_values),
        cluster_trill: category.as_deref().map(|c| ci_contains(c, "trill")),
        handstream_cluster: category.as_deref().map(|c| ci_contains(c, "handstream")),
        cluster_bpm: weighted_mean_cluster_bpm(get(parsed, "clusters")),
        jumpstream_cluster: category.as_deref().map(|c| ci_contains(c, "jumpstream")),
        handstream_endurance: four_key_rice && has_handstream_endurance(msd),
        // /maps files a chart with its base vector standing in here whether
        // or not the chart reads as LN (map_search chart_dan_tiles).
        msd_values: if key_count == Some(4.0) { msd.cloned() } else { None },
        tech_score: if vetoes_tech { 0.0 } else { score_of("tech") },
        chordjack_score,
        motion: read_motion_features(motion),
        length_seconds,
        patterns,
        pattern_scores,
    }
}

// ---- tile filing (`danSkillsetBuckets`, `bucketsForClear`, `resolveTilesForClear`, `bucketingSkillset`)

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClusterFamily {
    Jack,
    Stream,
    Tech,
}

#[derive(Debug, PartialEq)]
struct Bucket {
    id: &'static str,
    tags: &'static [&'static str],
    skillsets: Option<&'static [&'static str]>,
    cluster_family: Option<ClusterFamily>,
}

type Buckets = &'static [Bucket];

static RC_4K: [Bucket; 4] = [
    Bucket { id: "jack", tags: &["chordjack", "speedjack"], skillsets: Some(&["JackSpeed", "Chordjack"]), cluster_family: None },
    Bucket { id: "tech", tags: &[], skillsets: Some(&["Technical", "Jumpstream"]), cluster_family: None },
    Bucket { id: "speed", tags: &[], skillsets: Some(&["Stream"]), cluster_family: None },
    Bucket { id: "stamina", tags: &[], skillsets: Some(&["Handstream", "Stamina"]), cluster_family: None },
];
static RC_TAGS: [Bucket; 4] = [
    Bucket { id: "jack", tags: &["jack"], skillsets: None, cluster_family: Some(ClusterFamily::Jack) },
    Bucket { id: "tech", tags: &["tech"], skillsets: None, cluster_family: Some(ClusterFamily::Tech) },
    Bucket { id: "speed", tags: &["delay"], skillsets: None, cluster_family: None },
    Bucket { id: "stream", tags: &["chordstream", "bracket"], skillsets: None, cluster_family: Some(ClusterFamily::Stream) },
];

fn rice_buckets(key_count: f64) -> Buckets {
    if key_count == 4.0 {
        &RC_4K
    } else {
        &RC_TAGS
    }
}

fn find(buckets: Buckets, id: &str) -> Option<&'static Bucket> {
    buckets.iter().find(|b| b.id == id && b.skillsets.is_some())
}

fn chart_belongs_to_tag_bucket(bucket: &Bucket, chart: &ChartFacts) -> bool {
    match bucket.cluster_family {
        Some(ClusterFamily::Tech) => {
            if let Some(category) = chart.tech_category {
                return category;
            }
        }
        Some(family) => {
            let share = if family == ClusterFamily::Jack { chart.jack_share } else { chart.stream_share };
            if let Some(share) = share {
                return share >= CLUSTER_SHARE_MIN;
            }
        }
        None => {}
    }
    chart.patterns.iter().any(|tag| bucket.tags.contains(&tag.as_str()))
}

const SPEED_NEAR_TIE_MSD: f64 = 1.25;
const TECH_NEAR_TIE_MIN_SCORE: f64 = 0.8;
const TECH_NEAR_TIE_MSD_LEAD: f64 = 0.35;
const SPEED_TECH_BIAS: f64 = -0.4458;
const SPEED_TECH_TERMS: [(f64, f64, f64); 6] = [
    (0.0509, 0.0463, 1.0015),
    (0.0020, 0.0047, 0.8832),
    (0.0093, 0.0120, 1.0178),
    (0.2453, 0.0571, 0.2939),
    (-0.3798, 0.7222, -0.1484),
    (0.3912, 0.1990, 0.8007),
];
const SPEED_TECH_INPUT_CLIP: f64 = 3.0;
const SPEED_TECH_DUAL_LOW: f64 = 0.35;
const SPEED_TECH_DUAL_HIGH: f64 = 0.95;
const SPEED_TECH_MODEL_MAX_STREAM_GAP: f64 = 1.75;
const STAMINA_TILE_MIN_LENGTH_SECONDS: f64 = 240.0;
const STAMINA_HOLD_BASE_BAND: f64 = 0.5;
const STAMINA_HOLD_RIVALS: [&str; 3] = ["Technical", "Jumpstream", "Handstream"];
const HANDSTREAM_NEAR_TIE_MSD: f64 = 0.95;
const STAMINA_TILE_JACK_VETO_SHARE: f64 = 0.30;
const TRILL_JACK_MIN_CHORDJACK: f64 = 0.60;
const TRILL_JACK_CORROBORATED_CHORDJACK: f64 = 0.55;
const TRILL_JACK_CORROBORATED_SHARE: f64 = 0.15;
const TRILL_RUNNER_UP_MIN_LENGTH_SECONDS: f64 = 240.0;
const HANDSTREAM_TECH_MAX_LEAD: f64 = 1.5;
const ANCHORED_TECH_MIN_ANCHOR: f64 = 0.1;

fn stream_gap(values: Option<&Values>) -> f64 {
    match dominant_skillset(values) {
        None => 0.0,
        Some(top) => num(values, top) - num(values, "Stream"),
    }
}

fn speed_tech_probability(values: Option<&Values>, motion: Option<&Motion>, tech_score: f64) -> Option<f64> {
    let motion = motion?;
    let inputs = [motion.cross_hand_trill, motion.mini_jack, motion.anchor, motion.same_hand, num(values, "Technical") - num(values, "Stream"), tech_score];
    let mut z = SPEED_TECH_BIAS;
    for (index, &input) in inputs.iter().enumerate() {
        let (mean, sd, weight) = SPEED_TECH_TERMS[index];
        if !input.is_finite() {
            return None;
        }
        let standardised = (input - mean) / sd;
        z += weight * jsmath::max(-SPEED_TECH_INPUT_CLIP, jsmath::min(SPEED_TECH_INPUT_CLIP, standardised));
    }
    Some(1.0 / (1.0 + jsmath::exp(-z)))
}

fn speed_tech_tiles(values: Option<&Values>, motion: Option<&Motion>, tech_score: f64) -> Option<(&'static str, bool)> {
    let p = speed_tech_probability(values, motion, tech_score)?;
    Some((if p >= 0.5 { "tech" } else { "speed" }, p > SPEED_TECH_DUAL_LOW && p < SPEED_TECH_DUAL_HIGH))
}

fn stamina_hold_rival(values: Option<&Values>) -> f64 {
    let rivals: Vec<f64> = STAMINA_HOLD_RIVALS.iter().map(|s| num(values, s)).collect();
    jsmath::max_of(&rivals)
}

fn jack_contaminated(jack_share: Option<f64>, headline_spared: bool) -> bool {
    !headline_spared && jack_share.map_or(false, |share| share >= STAMINA_TILE_JACK_VETO_SHARE)
}

fn handstream_led_trill(chart: &ChartFacts, values: Option<&Values>) -> bool {
    if chart.cluster_trill != Some(true) {
        return false;
    }
    let read = chart.msd_values.as_ref().or(values);
    dominant_skillset(read) == Some("Handstream") || has_handstream_endurance(read)
}

fn chart_reads_as_flow(chart: &ChartFacts) -> bool {
    reads_as_flow(chart.cluster_bpm, chart.motion.as_ref().map(|motion| motion.roll4))
}

fn anchored_tech_handstream(chart: &ChartFacts, values: Option<&Values>) -> bool {
    if chart.tech_category != Some(true) || !chart_reads_as_flow(chart) {
        return false;
    }
    let Some(motion) = chart.motion.as_ref() else { return false };
    if !(motion.anchor >= ANCHORED_TECH_MIN_ANCHOR) {
        return false;
    }
    let read = chart.msd_values.as_ref().or(values);
    if dominant_skillset(read) != Some("Handstream") && !has_handstream_endurance(read) {
        return false;
    }
    let get = |key: &str| read.and_then(|v| v.get(key)).unwrap_or(0.0);
    get("Handstream") - get("Technical") <= HANDSTREAM_TECH_MAX_LEAD
}

fn headline_spares_jack_veto(chart: &ChartFacts) -> bool {
    if chart.handstream_cluster == Some(true) {
        return true;
    }
    if chart.tech_category != Some(true) && handstream_led_trill(chart, None) {
        return true;
    }
    chart.jumpstream_cluster == Some(true) && chart.tech_category != Some(true) && chart.cluster_trill != Some(true)
}

fn trill_is_jack(chart: &ChartFacts, values: Option<&Values>) -> bool {
    if chart.cluster_trill != Some(true) {
        return false;
    }
    if handstream_led_trill(chart, values) && chart_reads_as_flow(chart) {
        return false;
    }
    if chart.chordjack_score >= TRILL_JACK_MIN_CHORDJACK {
        return true;
    }
    chart.chordjack_score >= TRILL_JACK_CORROBORATED_CHORDJACK && chart.jack_share.unwrap_or(0.0) >= TRILL_JACK_CORROBORATED_SHARE
}

fn endurance_seconds(length_seconds: Option<f64>, rate: f64) -> Option<f64> {
    let length = length_seconds?;
    let played = length / if rate.is_finite() && rate > 0.0 { rate } else { 1.0 };
    Some(jsmath::max(length, played))
}

fn jumpstream_runner_up(values: Option<&Values>, contaminated: bool) -> &'static str {
    let pool: Vec<&str> = SKILL_RATING_SKILLSETS
        .iter()
        .copied()
        .filter(|&s| s != "Overall" && s != "Jumpstream" && !(contaminated && (s == "Stamina" || s == "Handstream")))
        .collect();
    dominant_skillset(Some(&pick_skillsets(values, &pool))).unwrap_or("Jumpstream")
}

#[allow(clippy::too_many_arguments)]
fn bucketing_skillset(
    values: Option<&Values>,
    length_seconds: Option<f64>,
    rate: f64,
    chart_tech_score: f64,
    chart_jack_share: Option<f64>,
    chart_handstream_cluster: bool,
    jack_veto_spared: bool,
) -> Option<&'static str> {
    let top = dominant_skillset(values)?;
    let contaminated = jack_contaminated(chart_jack_share, jack_veto_spared);
    if has_handstream_endurance(values) && !contaminated {
        return Some("Handstream");
    }
    let stream = num(values, "Stream");
    let demands_endurance = endurance_seconds(length_seconds, rate).map_or(false, |e| e >= STAMINA_TILE_MIN_LENGTH_SECONDS);
    if top == "Stamina" && demands_endurance && stamina_hold_rival(values) >= stream - STAMINA_HOLD_BASE_BAND && !contaminated {
        return Some(top);
    }
    let best = num(values, top);
    if top != "Handstream" && chart_handstream_cluster && !contaminated {
        let handstream = num(values, "Handstream");
        if handstream > 0.0 && handstream >= best - HANDSTREAM_NEAR_TIE_MSD {
            return Some("Handstream");
        }
    }
    let near_tie = if top == "Stream" || (stream > 0.0 && stream >= best - SPEED_NEAR_TIE_MSD) { "Stream" } else { top };
    if near_tie == "Stream" {
        let technical = num(values, "Technical");
        let tech_backed = chart_tech_score >= TECH_NEAR_TIE_MIN_SCORE && technical > 0.0 && technical >= stream - SPEED_NEAR_TIE_MSD;
        let lead_backed = chart_tech_score >= PATTERN_TAG_MIN_SCORE && technical > 0.0 && technical - stream >= TECH_NEAR_TIE_MSD_LEAD;
        return Some(if tech_backed || lead_backed { "Technical" } else { "Stream" });
    }
    if near_tie == "Handstream" && contaminated {
        let picked = pick_skillsets(values, &RICE_MSD_SKILLSETS);
        return bucketing_skillset(Some(&picked), None, 1.0, chart_tech_score, chart_jack_share, chart_handstream_cluster, jack_veto_spared);
    }
    if near_tie != "Stamina" || length_seconds.is_none() {
        return Some(near_tie);
    }
    if demands_endurance && !contaminated {
        return Some(near_tie);
    }
    let picked = pick_skillsets(values, &BASE_MSD_SKILLSETS);
    bucketing_skillset(Some(&picked), None, 1.0, chart_tech_score, chart_jack_share, chart_handstream_cluster, jack_veto_spared)
}

fn resolve_tiles_for_clear(filed: Vec<&'static Bucket>, buckets: Buckets, chart: &ChartFacts, values: Option<&Values>) -> Vec<&'static Bucket> {
    if filed.len() != 1 || filed[0].skillsets.is_none() {
        return filed;
    }
    let primary = filed[0];
    let add = |id: &str, filed: Vec<&'static Bucket>| match find(buckets, id) {
        Some(sibling) => vec![primary, sibling],
        None => filed,
    };
    let motion = chart.motion.as_ref();
    let tech_score = chart.tech_score;
    if primary.id == "tech" || primary.id == "speed" {
        if stream_gap(values) > SPEED_TECH_MODEL_MAX_STREAM_GAP {
            return filed;
        }
        let Some((modelled, shared)) = speed_tech_tiles(values, motion, tech_score) else { return filed };
        let Some(decided) = find(buckets, modelled) else { return filed };
        if !shared {
            return vec![decided];
        }
        let other_id = if modelled == "tech" { "speed" } else { "tech" };
        return match find(buckets, other_id) {
            Some(other) => vec![decided, other],
            None => vec![decided],
        };
    }
    if primary.id == "stamina" {
        if dominant_skillset(values) != Some("Stamina") {
            return filed;
        }
        let base = dominant_skillset(Some(&pick_skillsets(values, &BASE_MSD_SKILLSETS)));
        if base != Some("Stream") && base != Some("Technical") {
            return filed;
        }
        let Some((modelled, _)) = speed_tech_tiles(values, motion, tech_score) else { return filed };
        let lead = num(values, "Technical") - num(values, "Stream");
        if lead.abs() > SPEED_TECH_MODEL_MAX_STREAM_GAP {
            return if lead > 0.0 { add("tech", filed) } else { filed };
        }
        if modelled != "tech" {
            return filed;
        }
        return add("tech", filed);
    }
    filed
}

fn buckets_for_clear(buckets: Buckets, top_skillset: Option<&'static str>, chart: &ChartFacts, values: Option<&Values>, rate: f64) -> Vec<&'static Bucket> {
    if chart.jack_demand || trill_is_jack(chart, values) {
        if let Some(jack) = find(buckets, "jack") {
            return resolve_tiles_for_clear(vec![jack], buckets, chart, values);
        }
    }
    if let Some(over) = buckets.iter().find(|b| b.skillsets.is_some() && !b.tags.is_empty() && chart_belongs_to_tag_bucket(b, chart)) {
        return resolve_tiles_for_clear(vec![over], buckets, chart, values);
    }
    if anchored_tech_handstream(chart, values) {
        if let Some(tech) = find(buckets, "tech") {
            return resolve_tiles_for_clear(vec![tech], buckets, chart, values);
        }
    }
    let spared = headline_spares_jack_veto(chart);
    if chart.handstream_endurance && chart.tech_category == Some(false) && chart.cluster_trill == Some(false) && !jack_contaminated(chart.jack_share, spared) {
        if let Some(stamina) = find(buckets, "stamina") {
            return vec![stamina];
        }
    }
    let contaminated = jack_contaminated(chart.jack_share, spared);
    let effective_top = if top_skillset != Some("Jumpstream") || chart.cluster_trill.is_none() {
        top_skillset
    } else if chart.cluster_trill == Some(true) {
        if endurance_seconds(chart.length_seconds, rate).unwrap_or(0.0) >= TRILL_RUNNER_UP_MIN_LENGTH_SECONDS {
            Some(jumpstream_runner_up(values, contaminated))
        } else {
            top_skillset
        }
    } else if chart.tech_category == Some(true) || contaminated {
        Some(jumpstream_runner_up(values, contaminated))
    } else {
        Some("Stamina")
    };
    let rice_tiles = chart.rice_tiles.as_ref().filter(|tiles| tiles.iter().any(|id| buckets.iter().any(|b| b.id == id.as_str())));
    let filed: Vec<&'static Bucket> = match rice_tiles {
        Some(tiles) => tiles.iter().flat_map(|id| buckets.iter().filter(move |b| b.id == id.as_str() && b.skillsets.is_none())).collect(),
        None => buckets
            .iter()
            .filter(|b| match b.skillsets {
                Some(skillsets) => effective_top.map_or(false, |top| skillsets.contains(&top)),
                None => chart_belongs_to_tag_bucket(b, chart),
            })
            .collect(),
    };
    resolve_tiles_for_clear(filed, buckets, chart, values)
}

/// `danSkillsetBucketsForPlay` on the rice side for a clear at `rate` whose
/// tile vector is `values`.
fn rice_tiles(chart: &ChartFacts, values: Option<&Values>, rate: f64) -> Vec<String> {
    let buckets = rice_buckets(chart.key_count);
    let top = bucketing_skillset(
        values,
        chart.length_seconds,
        rate,
        chart.tech_score,
        chart.jack_share,
        chart.handstream_cluster == Some(true),
        headline_spares_jack_veto(chart),
    );
    buckets_for_clear(buckets, top, chart, values, rate).into_iter().map(|b| b.id.to_string()).collect()
}

// ---- entry points

/// A rice chart's tiles: `lean` is its classification at 1.0x and `base_msd`
/// its 1.0x MSD vector; `rate_msd` the vector at `rate` the clear files by.
pub(crate) fn rice_tile_chart(lean: &Lean, base_msd: Option<&Values>, length_seconds: Option<f64>, rate: f64) -> TileChart {
    let facts = chart_facts(&lean.to_js(), base_msd, length_seconds);
    TileChart::Rice { facts: Box::new(facts), rate }
}

impl TileChart {
    pub(crate) fn tiles(&self, msd: Option<&Values>) -> Vec<String> {
        match self {
            TileChart::None => Vec::new(),
            TileChart::Ln(tags) => tags.clone(),
            TileChart::Rice { facts, rate } => {
                // The vector a clear files by: the chart's own at its rate, or
                // the 1.0x one when the rate gave none with a top skillset.
                let values = msd.filter(|v| dominant_skillset(Some(v)).is_some()).or(facts.msd_values.as_ref());
                rice_tiles(facts, values, *rate)
            }
        }
    }

    /// The rice tiles filed by a caller's own MSD vector at the chart's rate.
    /// At 1.0x it also stands in for the chart's own vector.
    pub(crate) fn tiles_with(&self, msd: &Values) -> Vec<String> {
        match self {
            TileChart::Rice { facts, rate } if *rate == 1.0 && facts.key_count == 4.0 => {
                let mut facts = facts.clone();
                facts.handstream_endurance = !facts.reads_ln && has_handstream_endurance(Some(msd));
                facts.msd_values = Some(msd.clone());
                TileChart::Rice { facts, rate: *rate }.tiles(Some(msd))
            }
            _ => self.tiles(Some(msd)),
        }
    }

    /// For each tile, the pattern tags behind it that the chart carries
    /// (the tile's own tags past their tag line), strongest first. A tag
    /// that is the tile's own id is left out.
    pub(crate) fn tile_tags(&self, tiles: &[String]) -> Vec<(String, Vec<String>)> {
        tiles
            .iter()
            .map(|tile| {
                let tags = match self {
                    TileChart::Rice { facts, .. } => {
                        let tags = rice_buckets(facts.key_count).iter().find(|b| b.id == tile.as_str()).map_or(&[][..], |b| b.tags);
                        let mut carried: Vec<(String, f64)> = facts
                            .pattern_scores
                            .iter()
                            .filter(|(id, _)| id != tile && tags.contains(&id.as_str()) && facts.patterns.contains(id))
                            .cloned()
                            .collect();
                        carried.sort_by(|a, b| b.1.total_cmp(&a.1));
                        carried.into_iter().map(|(id, _)| id).collect()
                    }
                    _ => Vec::new(),
                };
                (tile.clone(), tags)
            })
            .collect()
    }
}
