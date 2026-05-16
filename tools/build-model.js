#!/usr/bin/env node
'use strict';

const fs   = require('fs');
const path = require('path');

const { DictionaryLoader }        = require('./lib/DictionaryLoader.js');
const { LiangPatternLoader }      = require('./lib/LiangPatternLoader.js');
const { FullLiangInterpreter }    = require('./lib/FullLiangInterpreter.js');
const { ModelSerializer }         = require('./lib/ModelSerializer.js');
const { AffixRuleParser }         = require('./lib/AffixRuleParser.js');
const { MorphologicalClassifier } = require('./lib/MorphologicalClassifier.js');
const { LanguageProfile, getBuiltInProfile } = require('./lib/LanguageProfile.js');

const BUILTIN = {
  de: {
    dic:  '../../dictionaries-main/dictionaries/de/index.dic',
    tex:  '../../tex-hyphen-master/hyph-utf8/tex/generic/hyph-utf8/patterns/tex/hyph-de-1996.tex',
    aff:  '../../dictionaries-main/dictionaries/de/index.aff',
    out:  '../public/models/de-v3.json',
    profile: 'de',
  },
  en: {
    dic:  '../../dictionaries-main/dictionaries/en/index.dic',
    tex:  '../../tex-hyphen-master/hyph-utf8/tex/generic/hyph-utf8/patterns/tex/hyph-en-gb.tex',
    aff:  '../../dictionaries-main/dictionaries/en/index.aff',
    out:  '../public/models/en-v3.json',
    profile: 'en',
  },
  fr: {
    dic:  '../../dictionaries-main/dictionaries/fr/index.dic',
    tex:  '../../tex-hyphen-master/hyph-utf8/tex/generic/hyph-utf8/patterns/tex/hyph-fr.tex',
    aff:  '../../dictionaries-main/dictionaries/fr/index.aff',
    out:  '../public/models/fr-v3.json',
    profile: 'fr',
  },
  es: {
    dic:  '../../dictionaries-main/dictionaries/es/index.dic',
    tex:  '../../tex-hyphen-master/hyph-utf8/tex/generic/hyph-utf8/patterns/tex/hyph-es.tex',
    aff:  '../../dictionaries-main/dictionaries/es/index.aff',
    out:  '../public/models/es-v3.json',
    profile: 'es',
  },
};

function parseArgs(argv) {
  const args = argv.slice(2), opts = {};
  for (let i = 0; i < args.length; i++) {
    const k = args[i].replace(/^--/, '');
    if (args[i].startsWith('--') && (!args[i+1] || args[i+1].startsWith('--'))) opts[k] = true;
    else if (args[i].startsWith('--')) { opts[k] = args[i+1]; i++; }
  }
  return opts;
}

function log(msg) { process.stdout.write(msg + '\n'); }

function logProgress(cur, total, t0) {
  const pct  = ((cur/total)*100).toFixed(1);
  const rate = cur > 0 ? Math.round(cur/((Date.now()-t0)/1000)) : 0;
  const eta  = cur > 0 ? (((total-cur)/(cur/((Date.now()-t0)/1000)))/60).toFixed(1) : '?';
  process.stdout.write(`\r  ${cur.toLocaleString()} / ${total.toLocaleString()} (${pct}%)  ${rate} w/s  ETA ${eta}m   `);
}

async function buildOne({ lang, dicPath, texPath, affPath, outPath, profileKey }) {
  const here = __dirname;
  const res  = p => path.isAbsolute(p) ? p : path.resolve(here, p);

  dicPath  = res(dicPath);
  texPath  = res(texPath);
  outPath  = res(outPath);
  affPath  = affPath ? res(affPath) : null;

  log('');
  log(`════ ${lang.toUpperCase()} ════ profile:${profileKey} ════`);

  const profile = (() => { try { return getBuiltInProfile(profileKey); } catch { return new LanguageProfile({ language: lang }); } })();

  log('1/4  Dictionary …');
  const t1 = Date.now();
  const lemmata = new DictionaryLoader({
    minLength: profile.dictMinLength, maxLength: profile.dictMaxLength,
    lowercase: true, includeProper: false, encoding: profile.dictionaryEncoding,
  }).loadFromFile(dicPath);
  log(`     ${lemmata.length.toLocaleString()} entries  (${Date.now()-t1}ms)`);

  log('2/4  Patterns …');
  const t2 = Date.now();
  const patterns = new LiangPatternLoader().loadFromFile(texPath);
  log(`     ${patterns.length.toLocaleString()} patterns  (${Date.now()-t2}ms)`);

  log('3/4  Classifying …');
  const t3 = Date.now();
  if (affPath && fs.existsSync(affPath)) {
    const sum = AffixRuleParser.summarize(new AffixRuleParser().loadFromFile(affPath));
    log(`     .aff: ${sum.totalFlags} flags, ${sum.totalRules} rules`);
  } else {
    log('     No .aff — heuristic only');
  }
  const classifier = new MorphologicalClassifier(profile);
  const classes    = classifier.classifyAll(lemmata);
  const counts = {};
  for (const { category } of classes) counts[category] = (counts[category]||0)+1;
  for (const [c,n] of Object.entries(counts).sort((a,b)=>b[1]-a[1]))
    log(`       ${c.padEnd(12)} ${n.toLocaleString()}`);
  log(`     Done (${Date.now()-t3}ms)`);

  log('4/4  Syllabify + model …');
  const t4     = Date.now();
  const interp = new FullLiangInterpreter(patterns, { left: profile.hyphenMinLeft, right: profile.hyphenMinRight });
  const serial = new ModelSerializer({ lang, orthography: profile.orthography, label: profile.label });

  for (let i = 0; i < lemmata.length; i++) {
    const syls = interp.applyToWord(lemmata[i].lemma);
    const { category, subcategory } = classes[i];
    serial.addWord(syls, { category, subcategory });
    if ((i+1) % 5000 === 0 || i === lemmata.length-1) logProgress(i+1, lemmata.length, t4);
  }
  log('');

  const stats = serial.getStats();
  log(`     ${lemmata.length.toLocaleString()} words | ${stats.uniqueAll.toLocaleString()} syllables | ${stats.markovBigrams.toLocaleString()} bigrams`);
  log(`     Categories: ${stats.categories.join(', ')}`);

  const model   = serial.toJSON();
  const jsonStr = JSON.stringify(model);
  const outDir  = path.dirname(outPath);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, jsonStr, 'utf8');
  log(`     Written: ${outPath}  (${(Buffer.byteLength(jsonStr)/1024).toFixed(1)} KB)`);

  return model._meta.stats;
}

async function main() {
  const cli   = parseArgs(process.argv);
  const langs = cli.all ? (cli.langs || 'de,en,fr,es').split(',') : [cli.lang || 'de'];
  const results = {};

  for (const lang of langs) {
    const cfg = BUILTIN[lang] ?? {};
    try {
      results[lang] = await buildOne({
        lang,
        dicPath:    cli.dic  || cfg.dic  || '',
        texPath:    cli.tex  || cfg.tex  || '',
        affPath:    cli.aff  || (cfg.aff  ? cfg.aff : null),
        outPath:    cli.out  || cfg.out  || `../public/models/${lang}-v3.json`,
        profileKey: cli.profile || lang,
      });
    } catch (err) {
      log(`ERROR (${lang}): ${err.message}`);
      process.stderr.write(err.stack + '\n');
    }
  }

  if (langs.length > 1) {
    log('\n══ Summary ══');
    for (const [l, s] of Object.entries(results))
      log(`  ${l}: ${s.wordCount.toLocaleString()} words, ${s.uniqueAll.toLocaleString()} syllables, ${s.markovBigrams.toLocaleString()} bigrams`);
  }
}

main().catch(err => { process.stderr.write('FATAL: ' + err.message + '\n'); process.exit(1); });
