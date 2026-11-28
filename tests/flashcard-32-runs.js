'use strict';
/* flashcard-32-runs.js: the card suites again, every card in them a card of software 3.2 (the same list as flashcard-30-runs.js).
 *
 *     node tests/flashcard-32-runs.js              (each suite in turn, one at a time)
 *     node tests/flashcard-32-runs.js card-cancel  (those named)
 *
 * The runner is tests/flashcard-30-runs.js, told to make the version 3.2. A check that is of one software's own numbers asks
 * tests/flashcard-kit.js (CARD_V, waitAskings, historyHold) for the run's. */
process.env.FOXY_RUNS_VERSION = '3.2';
require('./flashcard-30-runs.js');
