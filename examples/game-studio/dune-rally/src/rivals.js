import { makeField } from '../../arcade/src/field.js'

/** How fast a good drive is on each stage, in seconds from the start line. */
export const pars = [52.5, 45.5, 66]
const names = ['Mara Lindqvist', 'Tomas Reyes', 'Aiko Harada', 'Ben Okafor', 'Elif Demir', 'Jonas Weber', 'Priya Nair']
/** Who else drives: how much longer the fastest and the slowest of them need. */
export const classes = [{ name: 'Club', from: 1.16, to: 1.5 }, { name: 'National', from: 1.05, to: 1.28 }, { name: 'Works', from: 0.95, to: 1.1 }]
export const medals = [['Gold', 1.04], ['Silver', 1.14], ['Bronze', 1.3]]
export const { medalOf, rivalTimes, standing } = makeField({ pars, names, classes, medals })
