/**
 * The site's version history — the one place a release is written down.
 *
 * Everything that wants to know what is running reads it from here: the debug
 * page renders the whole list, `APP_VERSION` is the top entry's number, and
 * `scripts/version-check.mjs` holds package.json to the same number so the two
 * cannot quietly drift apart.
 *
 * Newest first. A release is added at the top: bump the minor for a new tool or
 * a feature you would tell someone about, the patch for fixes and polish. Dates
 * are ISO, because a site read from several countries should not make anyone
 * guess whether 08-09 is August or September.
 */
export interface Release {
  /** `major.minor.patch` — must match package.json for the newest entry */
  version: string;
  /** ISO `YYYY-MM-DD`, the day the work landed */
  date: string;
  /** one short line per change, in the words a user would use */
  changes: string[];
}

export const RELEASES: Release[] = [
  {
    version: '1.14.0',
    date: '2026-12-12',
    changes: [
      'PoE2 Tree Route at /poe2-tree (not in the menu): mark the passives you want on the Path of Exile 2 tree and get the fewest-points route from your class start, searched by 5 parallel workers',
    ],
  },
  {
    version: '1.13.0',
    date: '2026-12-09',
    changes: [
      'Path of Building (Rust) is gone from the site: the official web version replaces it, and old /pob and /web-pob links open the home page',
    ],
  },
  {
    version: '1.12.1',
    date: '2026-11-22',
    changes: [
      'Atlas: search finds choice nodes by their options, so "mercenary" lights Merged Worlds and "mirage" lights Outside Entities',
    ],
  },
  {
    version: '1.12.0',
    date: '2026-11-22',
    changes: [
      'Minesweeper: item level, area level and map tier can each be an exact match or a minimum (that level and higher)',
      'Minesweeper: an exact level is exact now; "tier: 1" no longer lights tiers 10-19 and 100 too',
    ],
  },
  {
    version: '1.11.1',
    date: '2026-11-22',
    changes: [
      'Atlas: atlas-blush-beta links made on the 3.30.0c tree import too; a link that fits both 3.30 trees opens on the one selected, with a note',
    ],
  },
  {
    version: '1.11.0',
    date: '2026-11-22',
    changes: ['Atlas: Import also opens atlas-blush-beta.vercel.app links'],
  },
  {
    version: '1.10.1',
    date: '2026-11-19',
    changes: [
      'Atlas summary: 61 more 3.30 modifiers read right once they reach 100%, from a fresh export of the game',
    ],
  },
  {
    version: '1.10.0',
    date: '2026-11-19',
    changes: [
      'Atlas: the 3.30.0c tree — Celestial Presence and Runic Distortion, moved Legion nodes, new wordings',
      'Atlas: links made on the first 3.30 tree still open on it, as "3.30 (3.30.0)"',
      'Atlas: the 3.30 painting is drawn at its in-game size',
    ],
  },
  {
    version: '1.9.0',
    date: '2026-11-19',
    changes: ['Atlas: paste a poeplanner or hypostasis link into Import to open that tree here'],
  },
  {
    version: '1.8.0',
    date: '2026-08-31',
    changes: ['Codex removed — saved atlas builds and saved strategies already did most of it'],
  },
  {
    version: '1.7.3',
    date: '2026-08-31',
    changes: ['Codex: an atlas can be started by hand, the same way a strategy can'],
  },
  {
    version: '1.7.2',
    date: '2026-08-31',
    changes: [
      'Codex: the examples say so on the card, until you edit one',
      'Chromatic Calc off the menu — deprecated, and still at /chromatic',
    ],
  },
  {
    version: '1.7.1',
    date: '2026-08-31',
    changes: ['Codex: an Example button, so an empty one shows what it is for'],
  },
  {
    version: '1.7.0',
    date: '2026-08-31',
    changes: [
      'Codex (beta): keep the trees and scarab setups you run, and what a night of them paid',
      'Codex: side by side — several setups as columns, with the best net and rate marked',
      'Atlas and Strategy got a Codex button, which carries the points and the scarabs with it',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-08-19',
    changes: ['Voyage Builder: how many whole Voyages your Charts make, and where each one goes'],
  },
  {
    version: '1.5.0',
    date: '2026-08-18',
    changes: [
      'Version history, and a debug page that shows it',
      'Atlas share codes follow the mode you are in, not a stale route',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-08-12',
    changes: ['Defense: a Tailoring Orb scales the rolls, not the total'],
  },
  {
    version: '1.3.0',
    date: '2026-08-09',
    changes: [
      'Accounts: saved builds and strategies follow you between browsers',
      'Share links got short',
      'The site put on glass, and the menu moved to the top on narrow screens',
      'Atlas: search answers on the tree, and the tooltip counts what a click would add',
      'Atlas: what the tree grants, added up per mechanic',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-08-07',
    changes: [
      'Lucky: a third roll, for both directions at once',
      'Strategy: a tab for the map device, and a build selector that shows what is attached',
      'Minesweeper: a stash search that hides landmines, with number ranges',
      'Atlas: the free junction beside the centre stopped costing a point',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-08-05',
    changes: [
      'New tool: Kingsmarch Shipment — plan a shipment against a target value',
      'Atlas: a local library of saved builds, plus versioned import/export',
      'Atlas: share codes carry the finished tree, at half the length',
      'EXP: PoE 1 level 95+ penalty applied, and PoE 2 gaps flagged instead of guessed',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-08-01',
    changes: [
      'The Angular rewrite of poe-utils, with every old tool carried over',
      'New tool: Atlas Selector — a solver that plans a route through the tree',
      'Chromatic: column sorting restored',
    ],
  },
];

/** What is running: the newest release's number and the day it landed. */
export const APP_VERSION = RELEASES[0].version;
export const APP_DATE = RELEASES[0].date;
