/**
 * The build id of this page. scripts/build.py writes it into the page.
 * The id is "dev" when the site runs from the source folder.
 * @type {string}
 */
export const BUILD_ID = document.querySelector('meta[name="build"]')?.getAttribute("content") || "dev";

/**
 * Adds the build id to the address of a site file, so the browser gets the file of this build.
 * Use it for each file that the code loads with fetch.
 * @param {string} url The address of the file.
 * @returns {string} The address with the build id.
 */
export function withBuild(url) {
  return url + (url.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(BUILD_ID);
}

/** Shows the build id in the element with the id "build", if the page has one. */
export function showBuild() {
  const element = document.getElementById("build");
  if (element) element.textContent = BUILD_ID;
}
