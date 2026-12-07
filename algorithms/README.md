# Mania Tracker algorithms

The code that rates charts and players on [mania-tracker.com](https://mania-tracker.com): dan estimates, skillset tags, vibro detection, the LN model, Prism (the 6K-8K MSD calculator), and how a player's plays become skill ratings and a dan.

## Layout

| Folder | What it decides |
| --- | --- |
| `chart/` | Parsing `.osu` files, BPM, the Invert mod, star rating, pp, score accuracy formulas |
| `vibro/` | Whether a chart, or a chart at a given rate, can be played by shaking instead of hitting notes |
| `classification/` | A chart's dan verdict and pattern tags at a given rate, and whether it can count toward a player's dan |
| `dan-estimator/` | Chart features, pattern analysis, dan labels, LN identity and the in-house LN estimator |
| `ln/` | The LN model: hold timeline, required-action workload, the 4K LN rating and its four skillsets |
| `msd/` | How a chart's MSD is computed: MinaCalc, or Prism on 6K-8K |
| `prism/` | Prism 0.26, the MSD calculator for 6K, 7K and 8K, in Rust |
| `dan-calc/` | The dan calculator in Rust: a chart's dan at any rate, as the site shows it |
| `leoblack/` | The wrapper around LeoBlack's estimators and the Companella refinement |
| `player/` | Accuracy to Wife3 goal, per-play SSRs, skill ratings, dan clears, dan courses |
| `replay-judge/` | Reading `.osr` replay frames and judging each key press against the chart, for stable and lazer |

## How it fits together

A chart goes through `classification/chart-classifier.ts`, which picks the engine per keymode (LeoBlack for 4K, 6K and 7K, the in-house LN estimator as a fallback), runs vibro detection and LN identity, and returns a dan verdict and pattern tags.

A play goes through `player/skill-ratings.ts`: its accuracy becomes a Wife3 goal (a ScoreV2 goal on 6K-8K), MinaCalc or Prism rates the chart at that goal and rate, and a player's best plays per skillset are aggregated into their ratings. One play is kept per chart, rate and Invert setting.

`player/dan-clears.ts` turns plays into dan clears: each pass is judged against the accuracy bar of that dan ladder, credited at the chart's dan at the played rate, filed into skillset tiles, and averaged into a dan per tile and a headline dan.

## Prism

Prism 0.26 rates 6K, 7K and 8K charts, the keymodes MinaCalc was never built for. Its numbers are on the MSD scale and in MinaCalc's skillset slots. It is still under development and will become much more accurate in the future.

It is a Cargo workspace (`cargo build --release` in `prism/`):

- `crates/prism/src/workload.rs` splits the columns into two hands and builds each hand's strain from what it has to press, jack, hold and release, filing every unit of work under the pattern that asked for it. On 7K the centre column stays on one thumb for the whole chart, and the assignment that rates lower is used.
- `crates/prism/src/lib.rs` solves the 500ms section strains for the skill that scores a goal, maps that skill onto the MSD scale through fitted knots, and rates each skillset by how much of each section's work its pattern carried.
- `crates/prism/src/params.rs` holds the fitted constants per keymode.
- `crates/prism/src/ln_sections.rs`, `ln_lead.rs` and `crates/ln-skill/src/prism_ln.rs` give 6K-8K their LN rating: the same workload on constants fitted to LN charts, read over a hybrid's LN sections when it has enough of them.
- `crates/dan-core`, `crates/ln-skill`, `crates/chart-parser` and `crates/jsmath` are the parts of the chart code it reads, ported from the TypeScript in this folder. `jsmath` reproduces JavaScript's floating-point math so both give the same numbers.

The TypeScript calls it through the declarations in `msd/prism.ts`.

Goals are ScoreV2 accuracy, with no Wife3 conversion.

## Dan calculator

`dan-calc/` is the chart side of the site in Rust: the same dan estimate the site shows for a 4K, 6K or 7K chart, at any rate and played OD. Other keymodes come back with `supported: false` and no dan. It is a Cargo workspace (`cargo build --release` in `dan-calc/`) that reads the shared crates in `prism/crates`.

```toml
[dependencies]
dan-calc = { git = "https://github.com/aleju03/mania-tracker", branch = "main" }
```

```rust
let osu = std::fs::read_to_string("chart.osu")?;
let result = dan_calc::estimate(&osu, &dan_calc::Options { rate: 1.2, ..Default::default() })?;
if let Some(dan) = result.primary {
    println!("{} {:.2}", dan.display_name, dan.raw_dan);
}
```

`estimate` returns the headline dan (`primary`), the rice and LN dans when the chart has both, and the chart's MSD at that rate. `Options::od` takes `PlayedOd::Hr`, `PlayedOd::Ez` or an OD value, and `star_rating` defaults to the chart's osu! star rating computed from the file. `cargo run --release --example estimate -- chart.osu 1.2` prints the result for one chart.

- `crates/leoblack-*` are LeoBlack's estimators ported to Rust: the parser, Sunny, Daniel, Azusa, Roxy, XDC1, Mixed, Polaris, the Companella model, the pattern clustering and Interlude's star rating. `leoblack-ett` runs the MinaCalc builds LeoBlack uses as wasm under wasmtime.
- `crates/chart-pipeline` picks the engine per keymode, applies vibro detection, LN identity and the rate floor, and builds the verdict.
- `crates/dan-calc` is the entry point above.

## External code

- **LeoBlack** ([LeoBlackMT/osumania_map_analyser](https://github.com/LeoBlackMT/osumania_map_analyser), MIT): the Mixed, Sunny and LN estimators. Imported here as `leoblack/...`, and ported to Rust in `dan-calc/crates/leoblack-*` (license in `dan-calc/LICENSE-LEOBLACK`). The parser reads the key count from CircleSize as osu! does, rounding half to even, where upstream truncates it.
- **XDC1** (TheBagelOfMan, MIT, through LeoBlack's port): the 4K rice estimator Mixed blends with Roxy. Ported to Rust in `dan-calc/crates/leoblack-estimators/src/xdc1.rs`.
- **MinaCalc** ([Etterna](https://github.com/etternagame/etterna)): the MSD calculator, compiled to wasm. `msd/minacalc.ts` only declares the calls the rest of the code makes. `dan-calc/crates/leoblack-ett/minacalc` holds the wasm builds LeoBlack's estimators read.

## License

MIT, see [LICENSE](LICENSE).
