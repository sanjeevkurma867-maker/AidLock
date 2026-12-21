import {readFileSync,writeFileSync} from 'node:fs'
const read=name=>readFileSync(name,'utf8')
writeFileSync('AidLock-Demo.html',read('demo.template').replace('/*LEDGER*/',read('ledger.mjs').replaceAll('export function','function')))
