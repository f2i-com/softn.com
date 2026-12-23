import { makeField } from '../../arcade/src/field.js'

/** Seconds of a good ride on each run, with its gates and its tricks. */
export const pars = [57, 54.5, 53]
const names = ['Lena Brandt', 'Mateo Silva', 'Yuki Tanabe', 'Noor Haddad', 'Oskar Nyberg', 'Chloe Marchand', 'Sam Whitlock']
/** Who else rides: how much longer the fastest and the slowest of them need. */
export const classes = [{ name: 'Village', from: 1.14, to: 1.45 }, { name: 'Regional', from: 1.05, to: 1.27 }, { name: 'World Cup', from: 0.95, to: 1.1 }]
export const medals = [['Gold', 1.04], ['Silver', 1.14], ['Bronze', 1.32]]
export const { medalOf, rivalTimes, standing } = makeField({ pars, names, classes, medals })
