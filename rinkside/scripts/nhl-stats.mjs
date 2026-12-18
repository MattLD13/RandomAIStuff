// Season reports from the NHL stats API (api.nhle.com/stats/rest).
//
// Since 2026-12-17 the API answers only queries shaped like the ones nhl.com sends, and gives
// "400 Unsupported request (<reason>)" for anything else. What it requires:
//   - the season as a range, after the game type: gameTypeId=2 and seasonId<=S and seasonId>=S   (SEASON, CANONICAL_ORDER)
//   - isAggregate, isGame, sort, start and limit, in that order                                   (PARAM)
//   - sort by the row's id, ascending (teamId or playerId)                                        (SORT)
//   - at most 100 rows a page, start a multiple of the page size; limit=-1 is refused              (PAGINATION)
const STATS = 'https://api.nhle.com/stats/rest/en';
const PAGE = 100;

// Every row of one report (e.g. 'team/summary', 'skater/realtime', 'goalie/summary') for one regular season.
// idKey: the report's id column, 'teamId' or 'playerId'. get(url) returns parsed JSON or throws.
export async function seasonReport(get, report, season, idKey) {
  const cayenne = encodeURIComponent(`gameTypeId=2 and seasonId<=${season} and seasonId>=${season}`);
  const sort = encodeURIComponent(JSON.stringify([{ property: idKey, direction: 'ASC' }]));
  const rows = [];
  for (let start = 0; ; start += PAGE) {
    const d = await get(`${STATS}/${report}?isAggregate=false&isGame=false&sort=${sort}&start=${start}&limit=${PAGE}&cayenneExp=${cayenne}`);
    const page = d?.data || [];
    rows.push(...page);
    if (page.length < PAGE || rows.length >= (d.total ?? 0)) return rows;
  }
}
