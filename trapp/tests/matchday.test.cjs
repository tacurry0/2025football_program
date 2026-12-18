const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const league = require('../league-data');
const model = require('../features-model');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const script = read('script.js');

function navigation(mode) {
  const noop = () => {};
  const sections = [];
  const ctx = vm.createContext({
    currentMode: mode, currentIndex: 0, selectedYear: 2026, yearRequest: 0,
    visibleSections: [], allSections: [], renderedFeedYear: null, activeMonthTitle: {},
    window: { TrappLeague: league },
    scheduleData: ['2025-12-06', '2026-12-05', '2027-02-20', '2027-03-06'].map(date => ({date})),
    parseDate: date => new Date(date + 'T12:00:00'),
    getAvailableYears: () => [2025, 2026, 2027], HISTORY_END_YEAR: 2026, loadedHistoryYears: new Set([2026]),
    updateNGateAnnouncement: noop, updateYearTabState: noop, rebuildMonthTabs: noop, rebuildYearTabs: noop,
    filterScheduleMatchesByCompetition: rows => rows, rebuildScheduleCompetitionFilterOptions: noop,
    updateClubVisibility: noop, renderCalendar: noop, createScheduleCard: noop,
    document: { createElement: () => ({dataset: {set year(y) {this.y=String(y)}, get year() {return this.y}}, appendChild: noop}) },
    ultraFeed: { clientWidth: 390, scrollTo({left}) { this.scrollLeft = left; } },
    feedSlider: {
      set innerHTML(value) { sections.length = 0; },
      appendChild(el) { el.isConnected = true; el.offsetLeft = sections.length * 390; sections.push(el); },
      querySelectorAll: () => sections, querySelector: () => sections[0]
    }
  });
  for (const name of ['renderFeed','rebuildVisibleSections','getMonthItemsForYear','monthIndex',
    'syncMonthYear','updateActiveUI','scrollToIndex','shiftScheduleMonth','applyYearFilter']) {
    const start = script.search(new RegExp('^  (async )?function ' + name + '[(]', 'm'));
    assert.ok(start > 0, name);
    vm.runInContext(script.slice(start, script.indexOf('\n  }', start) + 4), ctx);
  }
  ctx.renderFeed();
  return ctx;
}

test('schedule strip skips January and synchronizes the year in both directions', () => {
  const n = navigation('feed');
  assert.equal(n.visibleSections.map(s=>s.dataset.ym).join(), '2026-12,2027-02,2027-03');
  n.ultraFeed.scrollLeft = 390;
  n.updateActiveUI();
  assert.equal(n.selectedYear, 2027);
  assert.equal(n.activeMonthTitle.textContent, '2027 / 02');
  assert.equal(n.monthIndex('2027-01'), 1);
  n.ultraFeed.scrollLeft = 0;
  n.updateActiveUI();
  assert.equal(n.selectedYear, 2026);
  assert.equal(n.activeMonthTitle.textContent, '2026 / 12');
});

test('calendar can page through an empty January and back to December', async () => {
  const n = navigation('calendar');
  n.scrollToIndex(11);
  for (const [delta, month] of [[1,'2027-01'], [1,'2027-02'], [-1,'2027-01'], [-1,'2026-12']]) {
    await n.shiftScheduleMonth(delta);
    assert.equal(n.visibleSections.length, 12);
    assert.equal(n.visibleSections[n.currentIndex].dataset.ym, month);
  }
});

test('holiday names include substitute and bridge holidays', () => {
  const window = {};
  vm.runInNewContext(read('schedule/holidays.js'), {window});
  const h = window.TrappHolidays;
  assert.equal(h['2026-09-22'], '国民の休日');
  assert.equal(h['2027-01-01'], '元日');
  assert.equal(h['2027-01-11'], '成人の日');
  assert.equal(h['2027-03-22'], '振替休日');
  assert.equal(h['2027-01-04'], undefined);
});

test('home removes the forecast outside its range without requesting a forecast', async () => {
  let removed = 0, updated = 0;
  const box = {dataset: {}, remove() { removed++; }, querySelector: () => null};
  const source = script.slice(script.indexOf('const fetchWeatherForDash'), script.indexOf('if (nextNiigata) fetchWeatherForDash'));
  const weather = vm.runInNewContext(source + '\nfetchWeatherForDash', {
    document: {getElementById: () => box}, updateWeatherUI: () => updated++
  });
  for (const days of [-6, 0, 17]) {
    box.dataset.date = new Date(Date.now() + days * 86400000).toISOString().slice(0,10);
    await weather('weather');
  }
  assert.equal(removed, 2);
  assert.equal(updated, 1);
});

test('head-to-head breakdown counts former venue names, one-goal games and the selected side', () => {
  const games = [
    {venue:'鳥栖スタジアム', homeSide:false, gf:2, ga:1, outcome:'W'},
    {venue:'新潟', homeSide:true, gf:0, ga:0, outcome:'D'},
    {venue:'ベストアメニティスタジアム', homeSide:false, gf:0, ga:2, outcome:'L'}
  ];
  const groups = Object.fromEntries(model.matchups(games,'駅前不動産スタジアム',2,'all').map(g=>[g.id,g.stats]));
  assert.equal(groups.venue.played,2);
  assert.equal(groups.venue.winRate,'50.0%');
  assert.equal(groups.close.W,1);
  assert.equal(groups.close.played,1);
  assert.equal(groups.home.D,1);
  assert.equal(groups.recent.L,0);
  assert.equal(model.matchups([], '未定', 5, 'away').some(g=>['home','away','venue'].includes(g.id)),false);
});
