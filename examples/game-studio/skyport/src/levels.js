/**
 * The stages. All measures are metres. A stage says where one can stand and what moves:
 * - `decks`: [left end, top, width, kind, thickness]. Rock, crates and walls stop a body from the side.
 * - `ferries`: [x, y, to x, to y, width, seconds]. They leave when somebody is on board.
 * - `lifts`: the same, but they never stop. The last number says where in its way one begins.
 * - `swings`: [x and y of the hook, length of the cable, width, how far it swings, where it begins].
 * - `wheels`: [x, y, radius, seats, seconds for one turn, width of a seat].
 * - `balloons`: [x, y, how deep one sinks, width], `planks`: [left end, top, width].
 * - `zips`: cables [x, y, to x, to y], `fans`: [x, y, width, height, how fast one rises].
 * - `gusts`: [from x, to x, how hard, every so many seconds, for how long, where it begins].
 * With `umbrella`, the courier has one along. `times` are the seconds for three and two stars, and until the ship leaves.
 * `tips` are said when somebody comes that far for the first time.
 * - `coins`: three brass tokens, `flags`: lamps from where one goes on after a fall. `ship` is where it waits.
 */
export const stages = [
  { name: 'Old harbour', hour: '7:10', look: 0, about: 'Run, jump and hold on to edges', times: [31, 45, 80],
    tips: [[-6, 'move'], [9, 'Hold jump to go further'], [22, 'Jump at the rock and hold on to its edge. Jump once more to climb'], [52, 'The ferry leaves when you are on board'], [101, 'Jump from the crates up to the cable']],
    start: [-6, 0], ship: [149.5, 1],
    decks: [[-14, 0, 24, 'rock'], [4, 1, 1.3, 'crate'], [12.5, 0.6, 6], [21, 1.4, 5], [28, 4.6, 12, 'rock'], [33, 5.7, 1.3, 'crate', 1.1], [34.3, 6.8, 1.3, 'crate', 2.2], [43, 3.2, 5], [51, 4, 4], [72, 4, 8], [83, 5.2, 3], [88.5, 6.4, 3], [94, 7.6, 3], [99.5, 6, 14, 'rock'], [105, 8.4, 1.8, 'crate', 2.4], [134, 0.6, 12]],
    ferries: [[57.2, 4, 70, 4, 3.4, 3]], zips: [[111.5, 8.7, 137, 3.2]],
    coins: [[35, 9.8], [64, 8], [95.5, 11.2]], flags: [[73.5, 4], [101, 6]] },
  { name: 'Cable bay', hour: '9:00', look: 0, about: 'Ferries leave when you are on board', times: [34, 49, 88],
    tips: [[2, 'This ferry comes back when you have missed it'], [56, 'Jump over the plates while the ferry goes on']],
    start: [-6, 0], ship: [166.5, 4],
    decks: [[-14, 0, 20, 'rock'], [24.5, 3, 5], [49, -3.5, 10, 'rock'], [65.6, 2, 1, 'wall', 1.1], [74.5, 2.5, 5], [101.5, 2.5, 6.5, 'rock'], [108, 5.8, 7, 'rock'], [135, -1, 6], [158, 4, 6]],
    ferries: [[7.9, 0, 22.7, 3, 3.2, 3.2], [60.8, -3.5, 72.8, 2.5, 3, 3.4], [81.4, 2.5, 99.6, 2.5, 3.2, 3.8], [142.9, -1, 156.2, 4, 3.2, 3.2]], zips: [[28, 5.6, 51, -1.2], [113.5, 8.5, 137, 1.6]],
    coins: [[15.4, 5.6], [66.1, 4.6], [90.5, 6.4]], flags: [[50.5, -3.5], [76, 2.5], [109.5, 5.8]] },
  { name: 'The lifts', hour: '11:30', look: 1, about: 'Up and down without a stop', times: [45, 65, 115],
    tips: [[1, 'Step onto the lift when it is down'], [86, 'Two lifts side by side: change where they meet']],
    start: [-6, 0], ship: [155.5, 14],
    decks: [[-14, 0, 20, 'rock'], [10.5, 7, 6], [20, 7, 3.5], [29, 2.4, 3], [37, 8.5, 5], [47, 12, 10, 'rock', 14], [61, 7.5, 4], [68, 4.5, 4], [83.5, 15, 5], [100.5, 20, 6], [133, 9.4, 7]],
    lifts: [[8, 0, 8, 7, 2.6, 5], [25.3, 7, 35, 7, 2.6, 5, 0.1], [44, 3, 44, 12.6, 2.6, 6, 0.3], [74.5, 4.5, 74.5, 15, 2.6, 6], [80, 15, 80, 5, 2.4, 6, 0.5], [91.5, 15, 91.5, 20, 2.4, 4.4], [96.8, 20, 96.8, 15, 2.4, 4.4], [143, 9.4, 152, 14, 2.8, 5]], zips: [[105.5, 22.6, 135, 12.2]],
    coins: [[30.5, 5], [77.3, 19], [94, 24.6]], flags: [[48.5, 12], [84.5, 15], [134.5, 9.4]] },
  { name: 'Crane yard', hour: '14:20', look: 1, about: 'What hangs on a cable swings', times: [55, 80, 140],
    tips: [[7, 'Jump off when the load swings your way']],
    start: [-6, 0], ship: [154.5, 3.4],
    decks: [[-14, 0, 21, 'rock'], [1.5, 1.2, 1.5, 'crate', 1.2], [21, 1, 4], [39.5, 2.4, 3.5], [45.5, 0, 24, 'rock'], [49, 2.4, 6, 'crate', 2.4], [55, 4.8, 6, 'crate', 4.8], [61, 7.2, 6, 'crate', 7.2], [81.5, 8, 3], [109.5, 9, 5], [146, 3, 4.5]],
    swings: [[13.6, 11.5, 11, 2.6, 0.45], [32.2, 13.5, 12, 2.6, 0.5, 0.25], [73.8, 18, 11, 2.6, 0.5], [90, 20, 11.5, 2.4, 0.42, 0.2], [101.3, 20.4, 11.5, 2.4, 0.42, 0.7], [138, 14.5, 12, 2.6, 0.45, 0.5]], zips: [[113.5, 11.6, 131, 5.8]],
    coins: [[13.6, 4.6], [58, 9], [95.6, 13]], flags: [[47, 0], [82.5, 8], [110.5, 9]] },
  { name: 'Updraft', umbrella: true, hour: '16:40', look: 2, about: 'Hold jump in the air to open the umbrella', times: [34, 48, 90],
    tips: [[7, 'Hold jump in the air to open your umbrella'], [17, 'Over a fan, the umbrella takes you up'], [63, 'Up the shaft, from one side to the other']],
    start: [-6, 0], ship: [140, 9],
    decks: [[-14, 0, 20, 'rock'], [15, 0, 5], [28.5, 7.5, 5], [57, 10, 6], [65.4, 9, 1.2, 'wall', 14], [65.4, 25, 1.2, 'wall', 9], [66.6, 15, 4, 'wall', 0.8], [71.2, 20, 4, 'wall', 0.8], [75.2, 21, 1.2, 'wall', 22], [75.2, 24, 7], [104, 14, 4], [119, 18, 5]],
    fans: [[24, -6, 5, 15], [40, -4, 5, 14], [50.5, -2, 5, 14.5], [71, 2, 8.4, 25], [113.3, 4, 5, 17]],
    coins: [[45.3, 12], [68.6, 18], [93, 21.6]], flags: [[58.5, 10], [77, 24], [105, 14]] },
  { name: 'Balloon field', umbrella: true, hour: '18:30', look: 2, about: 'Nothing here holds you for long', times: [33, 46, 90],
    tips: [[3, 'A balloon sinks while you stand on it'], [26, 'The seats of the wheel stay level']],
    start: [-6, 0], ship: [152, 5.4],
    decks: [[-14, 0, 20, 'rock'], [21.5, 2, 4], [42, 6, 4], [63.5, 11, 4], [100, 15, 4], [127, 12, 4.5]],
    balloons: [[9, 0.3], [13.4, 1], [17.8, 1.7], [50, 6.3], [54.6, 8], [59.4, 9.8], [107.5, 15], [112.6, 14.2], [117.8, 13.4], [123, 12.6]], wheels: [[33.6, 4, 6, 4, 11, 2.2], [76.5, 11, 6, 5, 12, 2.2], [91, 13, 6, 5, -12, 2.2]], zips: [[131, 14.5, 152, 8.4]],
    coins: [[33.6, 4], [54.6, 12], [83.8, 17]], flags: [[43, 6], [64.5, 11], [101, 15]] },
  { name: 'Old docks', umbrella: true, hour: '20:10', look: 3, about: 'Old planks, and wind that comes and goes', times: [26, 36, 75],
    tips: [[3, 'Old boards break under your feet, so keep going'], [20, 'The windsock shows when a gust comes. An umbrella catches more of it']],
    start: [-6, 0], ship: [139, 5],
    decks: [[-14, 0, 20, 'rock'], [18, 1, 4], [30.5, 1.5, 3], [41.5, 2, 3], [63, 4.4, 4.5], [71, 8, 8, 'rock', 9], [89, 12.4, 4], [125, 5, 3.5]],
    planks: [[7.6, 0], [11.2, 0.5], [14.8, 1], [47, 2.6, 1.9], [51, 3.1, 1.9], [55, 3.6, 1.9], [59, 4.1, 1.9], [81.4, 9.2], [85.2, 10.8], [113.5, 5.8, 1.9], [117.2, 5.6, 1.9], [121, 5.3, 1.9]], gusts: [[22, 45, 13, 4.5, 2.2], [46, 63, -10, 4.4, 2, 1], [93, 112, -9, 4, 1.8, 2], [128, 139, 12, 4.5, 2]], zips: [[92.5, 14.9, 112.5, 8.4]], balloons: [[132.2, 5.4]],
    coins: [[26.3, 5], [57, 7.6], [84, 14.4]], flags: [[42.5, 2], [64.5, 4.4], [90, 12.4]] },
  { name: 'Night storm', umbrella: true, hour: '22:45', look: 4, about: 'The last ship, and all of the harbour', times: [47, 67, 125], start: [-6, 0], ship: [221, 14],
    decks: [[-14, 0, 20, 'rock'], [22, 2, 4], [40.5, 3, 4], [57.5, 7, 5], [82, 12, 5], [102, 13, 9, 'rock', 12], [106, 15.4, 1.6, 'crate', 2.4], [126, 6.5, 4], [147, 8, 4], [170, 14, 5, 'rock', 9], [193, 12.5, 4], [211, 13.4, 3.5]],
    ferries: [[7.9, 0, 20.1, 2, 3.2, 2.8], [177, 14, 191, 12.5, 3, 3]], swings: [[33.2, 14, 12, 2.6, 0.5]], wheels: [[50.8, 4.5, 5, 4, -10, 2.2], [203.4, 12.5, 5, 4, 10, 2.2]], fans: [[70, -2, 5, 17], [77.6, 2, 4, 13], [161, 0, 6, 17]], planks: [[90, 12.3, 1.9], [94, 12.6, 1.9], [98, 12.9, 1.9]], zips: [[110, 15.7, 127.5, 9.2]], lifts: [[132.8, 6.5, 132.8, 12, 2.6, 5], [141.5, 12, 141.5, 6, 2.6, 5, 0.1]], balloons: [[153.5, 8.4]],
    gusts: [[62, 82, 9, 4.6, 2], [87, 101, -9, 4.2, 1.8, 1], [151, 169, 9, 4.8, 2.2]],
    coins: [[33.2, 6], [73.8, 16.6], [184, 17]], flags: [[58.5, 7], [103, 13], [148, 8], [171, 14]] },
]
