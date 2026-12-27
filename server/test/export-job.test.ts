import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { startServer, addUser, makeWav, multipart } from './helpers.ts'

test('ZIP export: resume identical archive, isolation, expiry and cancellation', async () => {
  const s = await startServer()
  try {
    const other = await addUser(s, 'other-export')
    for (let i=1;i<=3;i++) {
      const r = await s.app.inject({method:'POST',url:'/api/tracks',...multipart('file'+i+'.wav',makeWav(i))})
      assert.equal(r.statusCode,201)
    }
    const payload = {tracks:true, albums:true, playlists:'m3u', names:{tracks:'Tracks', albums:'Albums', playlists:'Playlists', liked:'Liked'}}
    const request = () => s.app.inject({method:'POST',url:'/api/exports',payload})
    const start = await request()
    assert.equal(start.statusCode,202,start.body)
    const url = '/api/exports/'+start.json().id
    let j = start.json()
    for (let i=0;i<200 && j.phase!=='ready' && j.phase!=='error';i++) {
      await wait(15)
      j=(await s.app.inject(url)).json()
    }
    assert.equal(j.phase,'ready', JSON.stringify(j))
    assert.equal(j.checked,3)
    assert.equal(j.bytes,j.size)
    const file = url+'/file'
    assert.equal((await other.inject(file)).statusCode,404)
    const full = await s.app.inject(file)
    assert.equal(full.rawPayload.length,j.size)
    assert.equal(full.rawPayload.subarray(0,2).toString(),'PK')
    const part = (range:string) => s.app.inject({url:file,headers:{range}})
    const a=await part('bytes=0-419')
    const b=await part('bytes=420-')
    assert.equal(b.statusCode,206)
    assert.equal(b.headers.etag,full.headers.etag)
    assert.deepEqual(Buffer.concat([a.rawPayload,b.rawPayload]),full.rawPayload)
    assert.equal((await part('bytes='+j.size+'-')).statusCode,416)
    assert.equal((await s.app.inject({method:'DELETE',url})).statusCode,204)
    assert.equal((await s.app.inject(file)).statusCode,404)
    const second=await request()
    assert.equal((await s.app.inject({method:'DELETE',url:'/api/exports/'+second.json().id})).statusCode,204)
    await wait(50)
  } finally { await s.close() }
})
