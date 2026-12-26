







export type Hover = { inside: boolean; holds: number };
export type HoverEvent = "enter" | "leave" | "hold" | "release";

export const initialHover: Hover = { inside: false, holds: 0 };

export function hoverReducer(state: Hover, event: HoverEvent): Hover {
  switch (event) {
    case "enter":
      return state.inside ? state : { ...state, inside: true };
    case "leave":
      return state.inside ? { ...state, inside: false } : state;
    case "hold":
      return { ...state, holds: state.holds + 1 };
    case "release": {


      const holds = Math.max(0, state.holds - 1);
      return { inside: holds > 0 ? state.inside : false, holds };
    }
  }
}

export const isHoverExpanded = (state: Hover): boolean => state.inside || state.holds > 0;
