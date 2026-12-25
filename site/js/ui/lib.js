// The view library: Preact with htm. All screens import it from this file, so only one line of
// the site names the vendored file. A page must load the library from one address only.

export {
  h,
  html,
  render,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "../vendor/htm-preact.standalone.module.js";
