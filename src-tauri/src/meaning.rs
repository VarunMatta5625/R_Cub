//! Search by meaning: finds notes that say what was asked in other words.
//!
//! A small sentence model bundled with the app (all-MiniLM-L6-v2) turns passages of each note into
//! vectors, on this Mac. The passages are cut from the word-search index, so this sees exactly what
//! word search sees: no locked text, and the words recognised in pictures and PDFs.
//!
//! The vectors are derived data: never synced, rebuilt from the notes whenever they are missing.

use crate::store::{Filter, Result, Store, Summary};
use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::bert::{BertModel, Config};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokenizers::{Tokenizer, TruncationParams};

/// The model was trained on at most this many tokens; longer input is cut.
const MAX_TOKENS: usize = 256;
/// Words in one passage. About 120 words of English stay inside `MAX_TOKENS`.
const PASSAGE_WORDS: usize = 90;
/// A block shorter than this (a heading, a one-line lead-in) joins the block after it.
const SHORT_BLOCK_WORDS: usize = 8;
/// A very long PDF is indexed up to here (about 900,000 words).
const MAX_PASSAGES: usize = 10_000;
/// The passages are small: more threads than this mostly spin, using several times the power for
/// little speed.
const THREADS: &str = "2";
/// Bump when passages or their vectors are made differently, so everything is rebuilt.
const FORMAT: u8 = 1;
/// Results below this similarity are noise, not matches.
const FLOOR: f32 = 0.25;
const RESULTS: usize = 5;
const CHECK_EVERY: std::time::Duration = std::time::Duration::from_secs(3);

/// Caps the threads the model's maths library starts. It only listens to the environment.
///
/// # Safety
/// Changes the process environment, so it must run before any other thread exists.
pub unsafe fn limit_threads() {
    for name in ["CANDLE_NUM_THREADS", "RAYON_NUM_THREADS"] {
        // SAFETY: the caller guarantees there are no other threads yet.
        unsafe { std::env::set_var(name, THREADS) };
    }
}

pub struct Model {
    bert: BertModel,
    tokenizer: Tokenizer,
}

impl Model {
    pub fn load(dir: &Path) -> std::result::Result<Model, String> {
        let text = |e: &dyn std::fmt::Display| format!("meaning model: {e}");
        let config: Config = serde_json::from_slice(&std::fs::read(dir.join("config.json")).map_err(|e| text(&e))?).map_err(|e| text(&e))?;
        let mut tokenizer = Tokenizer::from_file(dir.join("tokenizer.json")).map_err(|e| text(&e))?;
        tokenizer.with_padding(None);
        tokenizer.with_truncation(Some(TruncationParams { max_length: MAX_TOKENS, ..Default::default() })).map_err(|e| text(&e))?;
        let weights = std::fs::read(dir.join("model.safetensors")).map_err(|e| text(&e))?;
        let vars = VarBuilder::from_buffered_safetensors(weights, DType::F32, &Device::Cpu).map_err(|e| text(&e))?;
        let bert = BertModel::load(vars, &config).map_err(|e| text(&e))?;
        Ok(Model { bert, tokenizer })
    }

    /// The unit-length vector of a text: the mean of its token vectors.
    pub fn embed(&self, text: &str) -> std::result::Result<Vec<f32>, String> {
        let encoding = self.tokenizer.encode(text, true).map_err(|e| e.to_string())?;
        let run = || -> candle_core::Result<Vec<f32>> {
            let ids = Tensor::new(encoding.get_ids(), &Device::Cpu)?.unsqueeze(0)?;
            let types = ids.zeros_like()?;
            let hidden = self.bert.forward(&ids, &types, None)?;
            hidden.mean(1)?.squeeze(0)?.to_vec1()
        };
        let mut v = run().map_err(|e| e.to_string())?;
        let length = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
        v.iter_mut().for_each(|x| *x /= length);
        Ok(v)
    }
}

/// A vector kept as one signed byte per number: a quarter of the size, with the same ranking.
fn pack(v: &[f32]) -> Vec<u8> {
    let largest = v.iter().fold(1e-12f32, |m, x| m.max(x.abs()));
    v.iter().map(|x| (x / largest * 127.0).round() as i8 as u8).collect()
}

/// Cosine similarity between a unit vector and a packed one.
fn similarity(query: &[f32], packed: &[u8]) -> f32 {
    let (mut dot, mut length) = (0.0, 0.0);
    for (q, b) in query.iter().zip(packed) {
        let x = f32::from(*b as i8);
        dot += q * x;
        length += x * x;
    }
    dot / length.sqrt().max(1e-12)
}

/// Cuts a note's indexed text into passages of a paragraph or so.
pub fn passages(title: &str, text: &str) -> Vec<String> {
    let mut blocks: Vec<Vec<&str>> = Vec::new();
    // A PDF page break and the start of recognised picture text end a block, as a blank line does.
    for (part_no, part) in text.split(['\u{c}', '\u{1}']).enumerate() {
        let mut block = Vec::new();
        for (line_no, line) in part.lines().enumerate() {
            // The first line repeats the title, which every passage gets anyway.
            if part_no == 0 && line_no == 0 && line.trim_start_matches(['#', ' ']).trim() == title {
                continue;
            }
            if line.trim().is_empty() {
                blocks.push(std::mem::take(&mut block));
            } else {
                block.extend(line.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)));
            }
        }
        blocks.push(block);
    }
    blocks.retain(|b| !b.is_empty());
    let mut out = Vec::new();
    let mut carried: Vec<&str> = Vec::new();
    let last = blocks.len().saturating_sub(1);
    for (n, block) in blocks.into_iter().enumerate() {
        carried.extend(block);
        if carried.len() < SHORT_BLOCK_WORDS && n < last {
            continue;
        }
        out.extend(carried.chunks(PASSAGE_WORDS).map(|c| c.join(" ")));
        carried.clear();
    }
    if out.is_empty() && !title.is_empty() && title != "Untitled" {
        out.push(title.to_string());
    }
    out.truncate(MAX_PASSAGES);
    out
}

/// What the model reads for a passage: the note's title says what the passage is about.
fn input(title: &str, passage: &str) -> String {
    if title == "Untitled" || title == passage { passage.to_string() } else { format!("{title}. {passage}") }
}

fn key(input: &str) -> i64 {
    let mut h = DefaultHasher::new();
    (FORMAT, input).hash(&mut h);
    h.finish() as i64
}

/// Brings the vectors of one note up to date. Passages that have not changed are not read again.
pub fn index_note(store: &Store, model: &Model, id: &str) -> Result<()> {
    let Some(source) = store.meaning_source(id)? else { return Ok(()) };
    let mut known: HashMap<i64, Vec<u8>> = store.meaning_rows(id)?.into_iter().collect();
    let mut rows = Vec::new();
    for passage in passages(&source.0, &source.1) {
        let text = input(&source.0, &passage);
        let hash = key(&text);
        let vector = match known.get(&hash) {
            Some(v) => v.clone(),
            None => {
                let v = pack(&model.embed(&text)?);
                known.insert(hash, v.clone());
                v
            }
        };
        rows.push((hash, vector));
    }
    // Checked again inside: the note may have changed or been locked meanwhile.
    store.meaning_save(id, &source, &rows)
}

#[derive(Serialize, Debug)]
pub struct Related {
    #[serde(flatten)]
    pub note: Summary,
    /// The passage that matched best.
    pub passage: String,
    pub score: f32,
}

/// The notes of the current view whose passages are closest in meaning to the words searched for.
pub fn related(store: &Store, model: &Model, filter: &Filter) -> Result<Vec<Related>> {
    let Some((words, scope)) = filter.for_meaning() else { return Ok(Vec::new()) };
    let allowed: HashMap<String, Summary> = store.list(&scope)?.into_iter().filter(|n| !n.locked).map(|n| (n.id.clone(), n)).collect();
    let query = model.embed(&words)?;
    let mut best: HashMap<String, (f32, usize)> = HashMap::new();
    store.meaning_each(|id, seq, vector| {
        if !allowed.contains_key(id) {
            return;
        }
        let score = similarity(&query, vector);
        if score >= FLOOR && best.get(id).is_none_or(|(s, _)| score > *s) {
            best.insert(id.to_string(), (score, seq));
        }
    })?;
    let mut ranked: Vec<_> = best.into_iter().collect();
    ranked.sort_by(|a, b| b.1.0.total_cmp(&a.1.0));
    ranked.truncate(RESULTS);
    let mut allowed = allowed;
    let mut out = Vec::new();
    for (id, (score, seq)) in ranked {
        let (Some(note), Some((title, text))) = (allowed.remove(&id), store.meaning_source(&id)?) else { continue };
        let passage = passages(&title, &text).into_iter().nth(seq).unwrap_or_default();
        out.push(Related { note, passage: passage.chars().take(160).collect(), score });
    }
    Ok(out)
}

/// The bundled model, loaded when first needed and shared by the indexer and searches.
pub struct Meaning {
    dir: PathBuf,
    model: Mutex<Option<Arc<Model>>>,
}

impl Meaning {
    pub fn new(dir: PathBuf) -> Meaning {
        Meaning { dir, model: Mutex::new(None) }
    }

    pub fn model(&self) -> Result<Arc<Model>> {
        let mut slot = self.model.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(m) = slot.as_ref() {
            return Ok(m.clone());
        }
        let model = Arc::new(Model::load(&self.dir)?);
        *slot = Some(model.clone());
        Ok(model)
    }

    pub fn unload(&self) {
        *self.model.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

/// Reads new and changed notes in the background, at utility priority so typing never competes with it.
pub fn start(app: tauri::AppHandle) {
    use tauri::Manager;
    std::thread::spawn(move || {
        crate::ocr::lower_priority();
        let store = app.state::<Store>();
        let meaning = app.state::<Meaning>();
        // A note that cannot be read is skipped until the next launch rather than tried forever.
        let mut failed: HashSet<String> = HashSet::new();
        loop {
            let mut pass = || -> Result<()> {
                if !store.meaning_enabled()? {
                    return Ok(());
                }
                for id in store.meaning_pending()? {
                    if !store.meaning_enabled()? {
                        break;
                    }
                    if !failed.contains(&id) {
                        if let Err(e) = index_note(&store, &*meaning.model()?, &id) {
                            eprintln!("meaning: {id}: {e}");
                            failed.insert(id);
                        }
                    }
                }
                Ok(())
            };
            if let Err(e) = pass() {
                eprintln!("meaning: {e}");
            }
            std::thread::sleep(CHECK_EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Meta;

    fn model() -> Model {
        Model::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/minilm")).expect("run scripts/fetch-model.sh first")
    }

    fn filter(query: &str) -> Filter {
        Filter { view: "notes".into(), tag: None, query: Some(query.into()), limit: None }
    }

    #[test]
    fn passages_follow_blocks_and_drop_the_title_line() {
        let text = "Waves\nShort heading\n\nA wave carries energy from one place to another without carrying matter along.\n\nSound needs a medium while light does not need any medium at all.\u{1}text in a picture that is long enough here\u{c}second page words that are also long enough here";
        assert_eq!(
            passages("Waves", text),
            vec![
                "Short heading A wave carries energy from one place to another without carrying matter along.",
                "Sound needs a medium while light does not need any medium at all.",
                "text in a picture that is long enough here",
                "second page words that are also long enough here",
            ]
        );
        assert_eq!(passages("Only a title", "Only a title\n"), vec!["Only a title"]);
        assert!(passages("Untitled", "").is_empty());
        let long = "word ".repeat(200);
        assert_eq!(passages("T", &long).len(), 3);
    }

    /// The figures are what the same model gives in Python (transformers).
    #[test]
    fn the_model_matches_its_reference_implementation() {
        let m = model();
        let cos = |a: &str, b: &str| m.embed(a).unwrap().iter().zip(m.embed(b).unwrap()).map(|(x, y)| x * y).sum::<f32>();
        for (a, b, want) in REFERENCE {
            let got = cos(a, b);
            assert!((got - want).abs() < 0.005, "{a} / {b}: {got} is not {want}");
        }
        let v = m.embed("rounding keeps the ranking").unwrap();
        assert!((similarity(&v, &pack(&v)) - 1.0).abs() < 0.001);
    }

    #[test]
    fn finds_by_meaning_and_forgets_locked_and_trashed_notes() {
        let s = Store::open_memory().unwrap();
        let m = model();
        let add = |title: &str, body: &str| s.create(body, &Meta { title: title.into(), ..Meta::default() }).unwrap().summary.id;
        let bio = add("Cells", "Cells\nMitochondria produce ATP through oxidative phosphorylation.");
        let shop = add("Shopping", "Shopping\nOats, spinach, lentils, olive oil and coffee beans.");
        let index = || s.meaning_pending().unwrap().iter().for_each(|id| index_note(&s, &m, id).unwrap());
        index();
        assert!(s.meaning_pending().unwrap().is_empty());
        let hits = related(&s, &m, &filter("where do cells make their energy")).unwrap();
        assert_eq!(hits[0].note.id, bio);
        assert!(hits[0].passage.starts_with("Mitochondria"));
        assert!(related(&s, &m, &filter("rules of cricket")).unwrap().is_empty());
        assert!(related(&s, &m, &filter("cells -energy")).unwrap().is_empty(), "an exact search gets no guesses");

        s.set_flag(&bio, "trashed", true).unwrap();
        assert!(related(&s, &m, &filter("where do cells make their energy")).unwrap().iter().all(|h| h.note.id != bio));
        s.set_flag(&bio, "trashed", false).unwrap();

        s.lock(&bio, "pw").unwrap();
        assert!(s.meaning_rows(&bio).unwrap().is_empty(), "locking removes the vectors at once");
        index();
        assert!(s.meaning_rows(&bio).unwrap().is_empty());

        // An edit is noticed.
        s.save(&shop, "Shopping\nFix the squeaking bicycle brake.", &Meta { title: "Shopping".into(), ..Meta::default() }, None).unwrap();
        assert_eq!(s.meaning_pending().unwrap(), vec![shop.clone()]);
        index();
        assert_eq!(related(&s, &m, &filter("repair my bike")).unwrap()[0].note.id, shop);

        s.meaning_set_enabled(false).unwrap();
        assert!(s.meaning_rows(&shop).unwrap().is_empty());
        assert!(!s.meaning_enabled().unwrap());
    }

    const REFERENCE: [(&str, &str, f32); 4] = [
        ("how hard you need to push to speed something up", "Newton's second law: the net force on a body equals its mass times its acceleration.", 0.2106),
        ("oscillating spring", "Simple harmonic motion has a restoring force proportional to displacement.", 0.3066),
        ("Newton's second law: the net force on a body equals its mass times its acceleration.", "Groceries: oats, spinach, lentils, olive oil and coffee beans.", 0.0240),
        ("Naïve Bayes — café résumé", "$E = mc^2$ and \\frac{a}{b}", 0.0449),
    ];
}
