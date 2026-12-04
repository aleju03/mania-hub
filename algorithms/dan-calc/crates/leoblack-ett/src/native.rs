//! MinaCalc built from Etterna's C++ (`native/`), for the `native` feature.
//!
//! The sources are Etterna's at each version's tag, changed only where marked
//! `dan-calc`, so they give what the site's wasm builds give: the skill cap at
//! 100, `fastsqrt` as an exact square root, and nothing kept between runs.

use crate::versions::EttVersion;

type Compute = unsafe extern "C" fn(i32, f32, f32, *const u32, *const f32, i32, *mut f32) -> i32;

extern "C" {
    fn minacalc_0723_compute(keycount: i32, rate: f32, goal: f32, masks: *const u32, times: *const f32, rows: i32, out: *mut f32) -> i32;
    fn minacalc_0740_compute(keycount: i32, rate: f32, goal: f32, masks: *const u32, times: *const f32, rows: i32, out: *mut f32) -> i32;
    fn minacalc_0750_compute(keycount: i32, rate: f32, goal: f32, masks: *const u32, times: *const f32, rows: i32, out: *mut f32) -> i32;
    fn minacalc_0723_compute_all_rates(keycount: i32, masks: *const u32, times: *const f32, rows: i32, out: *mut f32) -> i32;
    fn minacalc_0740_compute_all_rates(keycount: i32, masks: *const u32, times: *const f32, rows: i32, out: *mut f32) -> i32;
    fn minacalc_0750_compute_all_rates(keycount: i32, masks: *const u32, times: *const f32, rows: i32, out: *mut f32) -> i32;
}

type ComputeAllRates = unsafe extern "C" fn(i32, *const u32, *const f32, i32, *mut f32) -> i32;

fn compute_all_rates(version: EttVersion) -> Option<ComputeAllRates> {
    match version {
        EttVersion::V0720 | EttVersion::V0723 => Some(minacalc_0723_compute_all_rates),
        EttVersion::V0740 => Some(minacalc_0740_compute_all_rates),
        EttVersion::V0750 => Some(minacalc_0750_compute_all_rates),
        EttVersion::V0680Unofficial | EttVersion::V0700 => None,
    }
}

fn compute(version: EttVersion) -> Option<Compute> {
    match version {
        EttVersion::V0720 | EttVersion::V0723 => Some(minacalc_0723_compute),
        EttVersion::V0740 => Some(minacalc_0740_compute),
        EttVersion::V0750 => Some(minacalc_0750_compute),
        EttVersion::V0680Unofficial | EttVersion::V0700 => None,
    }
}

pub fn is_built_in(version: EttVersion) -> bool {
    compute(version).is_some()
}

/// The 8 values in MinaCalc's own order (`OFFICIAL_OUTPUT_ORDER`).
pub fn run(version: EttVersion, keycount: i32, rate: f64, goal: f64, masks: &[u32], times: &[f32]) -> Result<[f32; 8], String> {
    let Some(compute) = compute(version) else {
        return Err(format!("MinaCalc {} is not built in natively", version.key()));
    };
    let rows = masks.len().min(times.len());
    let rows = i32::try_from(rows).map_err(|_| format!("{rows} rows is too many for MinaCalc"))?;
    let mut out = [0f32; 8];
    // SAFETY: both slices hold `rows` items and `out` has room for the 8 it writes.
    let ok = unsafe { compute(keycount, rate as f32, goal as f32, masks.as_ptr(), times.as_ptr(), rows, out.as_mut_ptr()) };
    if ok == 0 {
        return Err("minacalc_compute returned failure".into());
    }
    Ok(out)
}

/// The rates [`run_all_rates`] returns, in order: 0.7x to 2.0x in 0.1 steps.
pub const ALL_RATES: [f32; 14] = [0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0];

/// The MSD Etterna's song select shows: MinaCalc's all-rates `MinaSDCalc`,
/// which runs with `ssr` off (so no `grindscaler` on short charts) at goal
/// 0.93. One row of 8 values per entry of [`ALL_RATES`], each in
/// `OFFICIAL_OUTPUT_ORDER`.
pub fn run_all_rates(version: EttVersion, keycount: i32, masks: &[u32], times: &[f32]) -> Result<[[f32; 8]; 14], String> {
    let Some(compute) = compute_all_rates(version) else {
        return Err(format!("MinaCalc {} is not built in natively", version.key()));
    };
    let rows = masks.len().min(times.len());
    let rows = i32::try_from(rows).map_err(|_| format!("{rows} rows is too many for MinaCalc"))?;
    let mut out = [[0f32; 8]; 14];
    // SAFETY: both slices hold `rows` items and `out` is 14 * 8 contiguous f32s.
    let ok = unsafe { compute(keycount, masks.as_ptr(), times.as_ptr(), rows, out.as_mut_ptr().cast::<f32>()) };
    if ok == 0 {
        return Err("minacalc_compute_all_rates returned failure".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    // jumpstream with a jack every so often, for every skillset to have something
    fn rows(keycount: u32) -> (Vec<u32>, Vec<f32>) {
        let full = (1u32 << keycount) - 1;
        (0..1200u32)
            .map(|i| {
                let mask = match i % 7 {
                    0 => 0b1 | 0b100,
                    3 => full & 0b1010,
                    5 => 0b1,
                    _ => 1 << (i % keycount),
                };
                (mask, i as f32 * 0.09)
            })
            .unzip()
    }

    #[test]
    fn runs_alike_every_time() {
        for (version, keycount) in [(EttVersion::V0723, 4), (EttVersion::V0740, 4), (EttVersion::V0750, 4), (EttVersion::V0750, 7)] {
            let (masks, times) = rows(keycount);
            let first = run(version, keycount as i32, 1.0, 0.93, &masks, &times).unwrap();
            assert!(first.iter().all(|v| v.is_finite()) && first[0] > 5.0, "{} {keycount}K: {first:?}", version.key());
            let again: Vec<_> = (0..4)
                .map(|_| {
                    let (masks, times) = (masks.clone(), times.clone());
                    std::thread::spawn(move || run(version, keycount as i32, 1.0, 0.93, &masks, &times).unwrap())
                })
                .collect();
            for t in again {
                assert_eq!(t.join().unwrap().map(f32::to_bits), first.map(f32::to_bits));
            }
        }
        assert!(run(EttVersion::V0700, 4, 1.0, 0.93, &[1, 2], &[0.0, 0.1]).is_err());
    }

    #[test]
    fn all_rates_rise_with_rate() {
        for (version, keycount) in [(EttVersion::V0723, 4), (EttVersion::V0740, 4), (EttVersion::V0750, 4), (EttVersion::V0750, 7)] {
            let (masks, times) = rows(keycount);
            let all = run_all_rates(version, keycount as i32, &masks, &times).unwrap();
            assert!(all.iter().flatten().all(|v| v.is_finite()), "{} {keycount}K: {all:?}", version.key());
            assert!(all.windows(2).all(|w| w[1][0] > w[0][0]), "{} {keycount}K overall: {all:?}", version.key());
            // ssr off skips grindscaler, so on this 108 s chart the 1.0x row is
            // at least the single-rate (ssr on) result
            let single = run(version, keycount as i32, 1.0, 0.93, &masks, &times).unwrap();
            assert!(all[3][0] >= single[0] - 1e-4, "{} {keycount}K: {} vs {}", version.key(), all[3][0], single[0]);
        }
    }
}
