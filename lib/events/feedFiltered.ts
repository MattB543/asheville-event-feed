/**
 * /events and /events/top30 send the same first list to everyone (components/FirstEvents.tsx),
 * but a visitor's filters live in the link and in their browser. This script runs in the root
 * layout's <head>, before anything is drawn, and marks <html data-feed-filtered> when there are
 * any, so globals.css shows them the skeleton rather than a list that isn't theirs. EventFeed takes
 * the mark off once it's up.
 */

/**
 * The saved filters as EventFeed writes them when none is set. Anything else counts as a filter
 * (hasNonDefaultLocalStorageFilters is the feed's own check); a wrong guess only shows a skeleton.
 */
const UNSET: Record<string, string> = {
  search: '""',
  dateFilter: '"all"',
  priceFilter: '"any"',
  tagFilters: '{"include":[],"exclude":[]}',
  customDateRange: '{"start":null,"end":null}',
  showDailyEvents: 'false',
  // selectedTags is the old form of tagFilters
  ...Object.fromEntries(
    [
      'selectedTags',
      'selectedDays',
      'selectedTimes',
      'selectedLocations',
      'selectedZips',
      'blockedHosts',
      'blockedKeywords',
      'hiddenEvents',
    ].map((key) => [key, '[]'])
  ),
};

/** The filters a link can carry, and Top 30's `list`, which opens one of its other two lists */
const IN_LINK =
  '[?&](search|dateFilter|times|priceFilter|tagsInclude|tagsExclude|locations|dateStart|list)=';

export const feedFilteredScript = `(function () {
  var unset = ${JSON.stringify(UNSET)};
  var filtered = /${IN_LINK}/.test(location.search);
  try {
    for (var key in unset) {
      var saved = localStorage.getItem(key);
      if (saved && saved !== unset[key]) filtered = true;
    }
  } catch (e) {}
  if (filtered) document.documentElement.dataset.feedFiltered = '';
})();`;
