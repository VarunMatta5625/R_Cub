import { Facet } from "@codemirror/state";

/** Which note an editor is showing, for widgets and menus that need to know. */
export const noteIdOf = Facet.define<string, string>({ combine: (v) => v[0] ?? "" });
