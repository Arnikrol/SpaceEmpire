/**
 * The captain's order sheet, as a pure value.
 *
 * The server's `pending` sheet for the seat is the truth. The page keeps a copy so a click
 * can be composed against it; after a turn resolves (possibly while this page was only
 * polling) that sheet is empty, and a copy that outlived it would send last turn's builds
 * again. `syncOrders` is the one way back from a server answer, so no caller can drift.
 */

export const blankOrders = () => ({
  build: [], move: [], colonize: [], advance: false, cancel: [], refit: [], station: [],
});

const copyRows = (rows) => (Array.isArray(rows) ? rows.map((row) => ({ ...row })) : []);

/** The order sheet for a seat from a server state, never a turn behind. */
export const syncOrders = (state, seat) => {
  const sheet = { ...blankOrders(), ...(state?.pending?.[seat] ?? {}) };
  return {
    ...sheet,
    build: copyRows(sheet.build),
    move: copyRows(sheet.move),
    colonize: copyRows(sheet.colonize),
    cancel: copyRows(sheet.cancel),
    refit: copyRows(sheet.refit),
    // A course flown inside a sector is an order like any other: a sheet that forgot it lost
    // the captain's click on the next sync, which is what made flying feel dead.
    station: copyRows(sheet.station),
    advance: Boolean(sheet.advance),
  };
};
