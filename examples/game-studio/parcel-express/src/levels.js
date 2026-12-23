/** The routes: a colour and a shape for each, so that nobody needs to tell colours apart. */
export const routes = [
  { name: 'Harbour', tone: '#1c6fd4' },
  { name: 'Hills', tone: '#1c9a52' },
  { name: 'City', tone: '#f0ad12' },
  { name: 'Abroad', tone: '#d93a2b' },
  { name: 'Islands', tone: '#8150c8' },
]
export const marks = ['circle', 'triangle', 'square', 'cross', 'star']
/**
 * The shifts. `every` is how many seconds there are between two parcels at the start and at the end,
 * `size` how many parcels a cage takes. `blank` is the share without an address, `hurry` that of express.
 */
export const shifts = [
  { name: 'First sort', hour: '21:30', look: 0, count: 18, every: [4.2, 3], size: 5, hurry: 0, blank: 0, about: 'Two ways and one sorter', map: [
    '....A....',
    '....^....',
    '1>>>*>>>B',
  ] },
  { name: 'Three ways', hour: '22:15', look: 0, count: 24, every: [3.6, 2.5], size: 5, hurry: 0.1, blank: 0, about: 'Express parcels do not like to wait', map: [
    '....A....',
    '....^....',
    '1>>>*>>>B',
    '....v....',
    '....C....',
  ] },
  { name: 'Down the line', hour: '23:40', look: 1, count: 30, every: [3.2, 2.2], size: 5, hurry: 0.1, blank: 0, about: 'Two sorters, one after the other', map: [
    '...A...B....',
    '...^...^....',
    '1>>*>>>*>>>C',
    '...v........',
    '...D........',
  ] },
  { name: 'Two tunnels', hour: '00:50', look: 1, count: 34, every: [3.2, 2.1], size: 6, hurry: 0.12, blank: 0, about: 'Two lines become one', map: [
    '1>>v...A....',
    '...v...^....',
    '...>>>>*>>>B',
    '...^...v....',
    '2>>^...C....',
  ] },
  { name: 'Roundabout', hour: '02:10', look: 1, count: 38, every: [2.9, 1.9], size: 5, hurry: 0.12, blank: 0, about: 'What cannot go anywhere goes round again', map: [
    '....A..B..C...',
    '....^..^..^...',
    '1>>>*>>*>>*>>D',
    '..^.......v...',
    '..^<<<<<<<<...',
  ] },
  { name: 'No address', hour: '03:30', look: 2, count: 36, every: [3, 2], size: 6, hurry: 0.1, blank: 0.3, scan: [[4, 4]], about: 'The camera reads what nobody could read', map: [
    '......A...B..',
    '......^...^..',
    '1>*>>>*>>>*>>C',
    '..v...^...v..',
    '..>>>>^...D..',
  ] },
  { name: 'Rush hour', hour: '05:15', look: 3, count: 46, every: [2.8, 1.75], size: 6, hurry: 0.15, blank: 0, about: 'Two lines that meet and part', map: [
    '..A.....B.....',
    '..^.....^.....',
    '1>*>>>>>*>v...',
    '..v...^...v...',
    '2>>>*>*>>>>*>D',
    '....v......v..',
    '....C......E..',
  ] },
  { name: 'The last post', hour: '06:00', look: 4, count: 56, every: [2.6, 1.5], size: 6, hurry: 0.15, blank: 0.12, scan: [[8, 4]], about: 'Tomorrow is the holiday', map: [
    '....A...B......',
    '....^...^......',
    '1>>>*>>>*>>>*>C',
    '..^.........v..',
    '..^*<<<<<<<<<..',
    '...v......^....',
    '2>>>*>>>>>*>>>D',
    '....v.....^....',
    '....E.....3....',
  ] },
]
/** Three misses end the night that has no end. It uses the hall of the rush hour. */
export const endless = { name: 'Night without end', hour: '', look: 1, count: Infinity, every: [3.2, 1.2], size: 6, hurry: 0.14, blank: 0, about: 'It gets faster. Three mistakes and the night is over', map: shifts[6].map }
