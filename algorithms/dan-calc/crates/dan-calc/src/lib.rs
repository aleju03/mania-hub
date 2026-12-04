//! Dan estimates for osu!mania charts, as Mania Tracker computes them.
//!
//! ```no_run
//! let osu = std::fs::read_to_string("chart.osu").unwrap();
//! let result = dan_calc::estimate(&osu, &dan_calc::Options::default()).unwrap();
//! if let Some(dan) = result.primary {
//!     println!("{} ({:?}, {:.2})", dan.display_name, dan.family, dan.raw_dan);
//! }
//! ```

use std::panic::{catch_unwind, AssertUnwindSafe};

mod tiles;

use chart_pipeline::classifier::{ChartContext, ClassifyInput, DanVerdictHalf, Unported};
use chart_pipeline::companella::classify_chart_with_companella;
use chart_pipeline::lean::{chord_jack_rows, lean_classification};
use chart_pipeline::msd::{compute_msd, MsdOptions};
use dan_core::motion_features::motion_features;
use dan_core::note_bpm::compute_note_bpm;
use dan_core::parse_mania_beatmap;
use dan_core::rice_shape::rice_shape;
use dan_core::star_rating::calculate_mania_star_rating;
use leoblack_parser::OsuFileParser;

pub use chart_pipeline;
pub use chart_pipeline::PlayedOd;
pub use dan_core::vibro_sections::{VibroAnalysis, VibroStatus};

#[derive(Clone, Copy, Debug)]
pub struct Options {
    pub rate: f64,
    pub od: Option<PlayedOd>,
    pub vibro_adjusted: bool,
    pub star_rating: Option<f64>,
}

impl Default for Options {
    fn default() -> Self {
        Options { rate: 1.0, od: None, vibro_adjusted: false, star_rating: None }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Family {
    Rice,
    Ln,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Dan {
    pub family: Family,
    pub label: String,
    pub variant: Option<&'static str>,
    pub display_name: String,
    pub raw_dan: f64,
    pub confidence: f64,
    pub source: &'static str,
}

#[derive(Clone, Debug)]
pub struct Estimate {
    pub key_count: i32,
    pub supported: bool,
    pub primary: Option<Dan>,
    pub rice: Option<Dan>,
    pub ln: Option<Dan>,
    /// A rice-and-LN hybrid, the only charts the site shows both `rice` and `ln` for
    pub hybrid: bool,
    pub msd: Option<Vec<(String, f64)>>,
    pub vibro: Option<VibroAnalysis>,
    pub ln_ratio: f64,
    /// The skill tiles the site's /maps shows for the chart, primary first,
    /// read at `Options::rate`: the rice tile ids (4K `jack`, `tech`,
    /// `speed`, `stamina`; 6K/7K `jack`, `tech`, `speed`, `stream`) when the
    /// primary dan is rice, the LN skillset tags (4K `lnhybrid`,
    /// `lntechnical`, `lnwalls`, `lnspeed`; 7K `lngeneral`, `lnrelease`,
    /// `lninverse`, `lntech`) when it is LN. Empty with no dan.
    pub tiles: Vec<String>,
    /// Each tile of `tiles` with the pattern tags behind it the chart carries,
    /// strongest first: `chordjack`/`speedjack` under 4K `jack`, `delay`
    /// under 6K/7K `speed`, `chordstream`/`bracket` under 6K/7K `stream`.
    /// Empty for the other tiles.
    pub tile_tags: Vec<(String, Vec<String>)>,
    tile_chart: tiles::TileChart,
}

impl Estimate {
    /// `tiles`, filed by the caller's own MSD vector at `Options::rate` in
    /// place of the one computed from the .osu (same keys as `msd`). Only 4K
    /// rice tiles read the vector; other charts return `tiles` unchanged.
    pub fn tiles_for_msd(&self, msd: &[(String, f64)]) -> Vec<String> {
        self.tile_chart.tiles_with(&tiles::Values::from_pairs(msd))
    }

    /// `tile_tags` for the tiles `tiles_for_msd` gives.
    pub fn tile_tags_for_msd(&self, msd: &[(String, f64)]) -> Vec<(String, Vec<String>)> {
        self.tile_chart.tile_tags(&self.tiles_for_msd(msd))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Error(pub String);

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

fn dan(half: &DanVerdictHalf) -> Dan {
    Dan {
        family: if half.kind == "ln" { Family::Ln } else { Family::Rice },
        label: half.label.clone(),
        variant: half.variant,
        display_name: half.display_name.clone(),
        raw_dan: half.raw_dan,
        confidence: half.confidence,
        source: half.source,
    }
}

pub fn estimate(osu_text: &str, options: &Options) -> Result<Estimate, Error> {
    match catch_unwind(AssertUnwindSafe(|| estimate_inner(osu_text, options))) {
        Ok(Ok(e)) => Ok(e),
        Ok(Err(Unported(message))) => Err(Error(message)),
        Err(panic) => Err(Error(
            panic
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string()))
                .unwrap_or_else(|| "panic".into()),
        )),
    }
}

fn estimate_inner(osu_text: &str, options: &Options) -> Result<Estimate, Unported> {
    let map = parse_mania_beatmap(osu_text);
    let parsed = OsuFileParser::parse(osu_text);
    let msd = compute_msd(
        osu_text,
        &MsdOptions {
            key_count: Some(map.key_count),
            rate: Some(options.rate),
            adjust_vibro: options.vibro_adjusted,
            include_ln_skill: true,
            ..Default::default()
        },
        &map,
        Some(&parsed),
    );
    let star_rating = options
        .star_rating
        .or_else(|| Some(calculate_mania_star_rating(&map.notes, map.key_count, 1.0)))
        .filter(|s| s.is_finite() && *s > 0.0);
    let ctx = ChartContext::new(osu_text, &map, &parsed);
    let input = ClassifyInput {
        rate: if options.rate != 1.0 { Some(options.rate) } else { None },
        star_rating,
        total_length: if map.total_length > 0.0 { Some(map.total_length / 1000.0) } else { None },
        version: map.version.clone(),
        od_flag: options.od,
        adjust_vibro: options.vibro_adjusted,
        file_speed: Some(1.0),
        ..Default::default()
    };
    let c = classify_chart_with_companella(&ctx, &input, msd.as_ref().map(|m| m.msd_values()))?;
    let rate_values = msd.as_ref().map(|m| tiles::Values::from_pairs(&m.values));
    let mut estimate = Estimate {
        key_count: c.key_count,
        supported: c.supported,
        primary: c.primary.as_ref().map(dan),
        rice: c.rc.as_ref().map(dan),
        ln: c.ln.as_ref().map(dan),
        hybrid: chart_pipeline::lean::is_hybrid_chart(c.key_count, Some(c.ln_ratio), c.ln_rice_share, c.ln_work_share),
        msd: msd.map(|m| m.values),
        vibro: c.analysis.vibro_analysis.clone(),
        ln_ratio: c.ln_ratio,
        tiles: Vec::new(),
        tile_tags: Vec::new(),
        tile_chart: tiles::TileChart::None,
    };
    let length_seconds = Some(jsmath::round(map.total_length / 1000.0)).filter(|s| s.is_finite() && *s > 0.0);
    let tile_chart = match c.primary.as_ref().map(|p| p.kind) {
        _ if !c.supported => tiles::TileChart::None,
        None => tiles::TileChart::None,
        Some("ln") => {
            let mut tags: Vec<String> = Vec::new();
            for hit in &c.analysis.patterns.patterns {
                let id = hit.id.as_str();
                if hit.score > 0.0 && tiles::LN_SKILLSET_TAGS.contains(&id) && !tags.iter().any(|t| t == id) {
                    tags.push(id.to_string());
                }
            }
            tiles::TileChart::Ln(tags)
        }
        Some(_) => {
            // The chart's facts are read at 1.0x, as the site stores them.
            let at_base = options.rate == 1.0 && options.od.is_none() && !options.vibro_adjusted;
            let (base, base_msd) = if at_base {
                (c, rate_values.clone())
            } else {
                let base_msd = compute_msd(osu_text, &MsdOptions { key_count: Some(map.key_count), include_ln_skill: true, ..Default::default() }, &map, Some(&parsed));
                let base_input = ClassifyInput { rate: None, od_flag: None, adjust_vibro: false, ..input.clone() };
                let base = classify_chart_with_companella(&ctx, &base_input, base_msd.as_ref().map(|m| m.msd_values()))?;
                (base, base_msd.as_ref().map(|m| tiles::Values::from_pairs(&m.values)))
            };
            let kc = map.key_count as f64;
            let lean = lean_classification(
                base,
                compute_note_bpm(osu_text),
                motion_features(&map.notes, kc),
                rice_shape(&map.notes, kc, map.timing_points.as_deref(), map.bpm),
                chord_jack_rows(&map.notes),
            );
            tiles::rice_tile_chart(&lean, base_msd.as_ref(), length_seconds, options.rate)
        }
    };
    estimate.tiles = tile_chart.tiles(rate_values.as_ref());
    estimate.tile_tags = tile_chart.tile_tags(&estimate.tiles);
    estimate.tile_chart = tile_chart;
    Ok(estimate)
}
