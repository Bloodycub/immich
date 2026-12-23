// settings of the manage people page that are not part of the view filter
class PeopleManageSettings {
  // how many people one request of a save carries: the server writes every person, so a large save is sent in batches
  // that show progress and keep what is saved. A field so that a test can shorten it.
  saveBatchSize = 500;
  // how long one batch of a save may take before it counts as failed; a field so that a test can shorten it
  saveBatchTimeoutMs = 60_000;
}

export const peopleManageSettings = new PeopleManageSettings();

// What the manage page asks the server for. Everybody comes in one list, except when the unnamed are left out: the
// visible and the hidden people are then two lists, so that the named ones of each are near the start of its list.
export const MANAGE_PEOPLE_PARAMS = {
  all: { withHidden: true },
  visible: { withHidden: true, isHidden: false },
  hidden: { withHidden: true, isHidden: true },
} as const;
