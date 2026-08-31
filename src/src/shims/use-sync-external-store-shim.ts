// Replacement for the `use-sync-external-store/shim` package that react-i18next imports.
//
// That package is CommonJS and calls `require("react")`. Because `react` is external in this
// IIFE build, the bundler keeps that call literal, and wp-admin has no `require`, so the
// bundle throws `ReferenceError: require is not defined` and the settings page stays blank.
//
// The shim only backports `useSyncExternalStore` to React 16/17. WordPress bundles React 18,
// which has the hook, so re-export it from React.
export { useSyncExternalStore } from 'react'
