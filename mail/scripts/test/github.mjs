/** For tests: what goes to GitHub goes to a stand-in on this computer (github.ts), whose address stands in GITHUB_IS. The program asks the addresses it always asks. */
const real = globalThis.fetch;
globalThis.fetch = (to, ...more) => {
  const { hostname, pathname } = new URL(to);
  return ['api.github.com', 'codeload.github.com'].includes(hostname) ? real(`${process.env.GITHUB_IS}/${hostname}${pathname}`, ...more) : real(to, ...more);
};
