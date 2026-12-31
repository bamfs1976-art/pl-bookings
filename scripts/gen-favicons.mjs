/* RETIRED 21 October 2026. This script drew the old purple, fanned-cards mark.
 * Its source is in git history (before 21 October 2026). Every icon is now
 * committed artwork from the Flag & Card logo kit: favicon.svg, favicon.ico,
 * icons/*.png, icons/brand.svg, logo.svg and og.png. See docs/decisions.md,
 * "Name and logo (2026-12-30)". Running it would put an old logo back, so it
 * refuses to.
 */
console.error('%s is retired: the Flag & Card icons are committed artwork. See docs/decisions.md, "Name and logo (2026-12-30)".', process.argv[1]);
process.exit(1);
