import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
test('standalone demo runs all nine steps, rejects twice and resets',()=>{
 const html=readFileSync('AidLock-Demo.html','utf8')
 const log=[]
 const nodes=Object.fromEntries([...html.matchAll(/ id="(\w+)"/g)].map(m=>[m[1],{}]))
 nodes.events.prepend=item=>log.push(item)
 const document={getElementById:id=>nodes[id],createElement:()=>({})}
 vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document,structuredClone})
 for(let i=0;i<9;i++)nodes.next.onclick()
 assert.deepEqual(log.flatMap((item,i)=>item.innerHTML?[i+1]:[]),[2,5])
 assert.equal(nodes.paid.textContent,10)
 assert.equal(nodes.refunded.textContent,90)
 nodes.next.onclick()
 assert.equal(nodes.available.textContent,100)
})
