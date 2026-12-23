// Settings of the manage people page that are not part of the view filter.
class PeopleManageSettings {
  // How many people one save request carries. The server writes every person in a request, so a large save is sent in
  // batches, which shows progress and keeps what is already saved. This is a field so that a test can shorten it.
  saveBatchSize = 500;
  // How long one batch may take before it counts as failed. This is a field so that a test can shorten it.
  saveBatchTimeoutMs = 60_000;
}

export const peopleManageSettings = new PeopleManageSettings();

// What the manage page asks the server for. Everyone comes in one list, except when unnamed people are hidden. Then the
// visible and the hidden people are two lists, so that the named people of each are near the start of its list.
export const MANAGE_PEOPLE_PARAMS = {
  all: { withHidden: true },
  visible: { withHidden: true, isHidden: false },
  hidden: { withHidden: true, isHidden: true },
} as const;
