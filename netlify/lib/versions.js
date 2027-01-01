/* Flag & Card: which graded forecasts count towards the record.

   EACH LEAGUE ON ITS OWN CURRENT MODEL. Within a league one version is ever
   counted: old forecasts pooled with new ones report the average of two
   different things as one. Leagues change version at different times (the
   Premier League moved alone in December 2026), and holding every league to
   whichever moved last dropped the others from the total.

   THE CURRENT VERSION IS THE ONE THE LEAGUE IS PRICED WITH NOW, not the one on
   its newest graded row. In a winter break those differ: La Liga's newest
   graded forecasts were still a retired model's ten days after it had gone. A
   league with nothing graded on its current model is left out until it has,
   and its older forecasts are counted under `superseded`.

   currentVersion is PLDCore.recordVersion, which scripts/accas.mjs stamps the
   rows with. */
const C = require('../../assets/core.js');

const LEAGUES = ['PL', 'EFLC', 'LL', 'SA'];

const currentVersion = C.recordVersion;
const olderVersion = C.olderRecordVersion;

/* `all` is every graded row and `league` one code or null.
     inSeason  the latest season's rows, each league on its current version
     rows      the same, for the league asked for
     older     the latest season's rows on a version their league no longer uses
     before    the same season on the older method: each league on the one version
               its headline counted until the method changed, for the league asked for
     about     what the answer says about the versions behind `rows`:
       modelVersion   the one version behind the figure, or null when there are
                      several (mixedVersions true) or nothing is graded
       modelVersions  every league's current version, graded yet or not
       superseded     graded rows on a version their league no longer uses,
                      `before` among them
   `current` and `last` are only passed by the tests. */
function onCurrentModel(all, league, current = currentVersion, last = olderVersion) {
  const isCurrent = (r) => LEAGUES.includes(r.league) && r.model_version === current(r.league);
  /* Never mix seasons: matchday numbers repeat every year. */
  const season = all.reduce((m, r) => (r.season > m ? r.season : m), all[0].season || '');
  const inSeason = all.filter((r) => (r.season || '') === season && isCurrent(r));
  const rows = league ? inSeason.filter((r) => r.league === league) : inSeason;
  const superseded = {};
  const old = all.filter((r) => LEAGUES.includes(r.league) && !isCurrent(r));
  for (const r of old) {
    const v = r.model_version || 'unversioned';
    superseded[v] = (superseded[v] || 0) + 1;
  }
  const counted = [...new Set(rows.map((r) => r.model_version))];
  return {
    season, inSeason, rows,
    older: old.filter((r) => (r.season || '') === season),
    before: old.filter((r) => (r.season || '') === season && r.model_version === last(r.league) && (!league || r.league === league)),
    about: {
      modelVersion: counted.length === 1 ? counted[0] : null,
      mixedVersions: counted.length > 1,
      modelVersions: Object.fromEntries(LEAGUES.map((c) => [c, current(c)])),
      superseded,
    },
  };
}

module.exports = { LEAGUES, currentVersion, olderVersion, onCurrentModel };
