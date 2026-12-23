/**
 * The pictures each screen offers, in the order of its switch, and where each
 * one is loaded from. Kept out of PictureCard so a screen can name its views
 * without pulling anything in: the import() runs only once a view is chosen,
 * so somebody who stays on Table downloads none of it.
 */
export const HOLDING_VIEWS = [["depths", "Depths"], ["hanging", "Hanging"], ["lanes", "Lanes"]];
export const TRADE_VIEWS = [["flight", "Flight paths"], ["map", "Exit map"], ["bars", "Bars"]];

export const LOADERS = {
  depths: () => import("./Depths"),
  hanging: () => import("./Hanging"),
  lanes: () => import("./Lanes"),
  flight: () => import("./FlightPaths"),
  map: () => import("./ExitMap"),
  bars: () => import("./Bars"),
};
