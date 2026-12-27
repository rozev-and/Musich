import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { libraryNumbers } from '../src/lib/orderDisplay.ts'
import { emptyMesh, links, receive } from '../src/lib/node/mesh.ts'
import { fold } from '../src/lib/node/journal.ts'

test('Номер в библиотеке совпадает с ручным экспортом, сортировка не меняет теги', () => {
  const songs = [{ id:'a', libraryOrder:-7, trackNo:88 }, { id:'b', libraryOrder:5, trackNo:4 }, { id:'c',libraryOrder:27,trackNo:9 }]
  const moved = fold(songs, [], [{hlc:new Date().toISOString()+'/000000',type:'library.move',key:'c',value:{after:null}}]).tracks
  assert.deepEqual([...libraryNumbers(moved)], [['b',1],['a',2],['c',3]])
  assert.deepEqual(moved.map(t => t.trackNo),[88,4,9])
})

test('Смена маршрута: неверный сервер пропускаем, ответ резервного не стирает очередь основного', async (t) => {
  const storage = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)??null,removeItem:k=>storage.delete(k)
  }})
  globalThis.window = new EventTarget()
  const hooks = registerHooks({ resolve(specifier,ctx,next) {
    if (ctx.parentURL?.endsWith('/replicas.ts')) {
      if (specifier === '../api') return {shortCircuit:true,url:'data:text/javascript,export const getToken=()=>"primary",getViewAs=()=>null,api=async()=>globalThis.trust'}
      if (specifier === './mesh') return next('./mesh.ts',ctx)
    }
    return next(specifier,ctx)
  }})
  t.after(() => {
    hooks.deregister()
    delete globalThis.window
    delete globalThis.trust
    if(original) Object.defineProperty(globalThis,'localStorage',original)
    else delete globalThis.localStorage
  })
  const {renew, relay, audioCopy, routes, updateLinks} = await import('../src/lib/node/replicas.ts')
  const scope = 'aaaaaaaaaaaa:alice'
  const phone = emptyMesh(scope)
  const laptop = emptyMesh(scope)
  const key = 'route.'+'x'.repeat(43)
  globalThis.trust = { library:scope, links:[{remote:laptop.node,id:'abcdefghijkl',key:'y'.repeat(43)}],
    routes:['wrong','backup'].map(name=>({url:'https://'+name+'.test',key,user:'alice2',node:'bbbbbbbbbbbb'})) }
  await renew(scope,()=>phone,()=>scope)
  assert.equal(links(scope)[0].remote, laptop.node)
  updateLinks(phone,[])
  assert.deepEqual(links(scope),[])
  assert.deepEqual(routes('other:alice'),[])
  const song='1234567812345678'
  const event={id:phone.node+':1',node:phone.node,n:1,hlc:new Date().toISOString()+'/000000',base:null,key:song,type:'like.set',field:'like',value:true}
  let state=receive(phone,[event])
  let stored=0
  t.mock.method(globalThis,'fetch',async (uri,opts)=>{
    const u=new URL(uri)
    assert.equal(opts.headers.authorization,'Bearer '+key)
    assert.equal(opts.redirect,'error')
    if(u.hostname==='wrong.test') return Response.json({node:'wrong',version:2,user:'alice2'})
    if(u.pathname.endsWith('/hello')) return Response.json({node:'bbbbbbbbbbbb',version:2,user:'alice2',vector:{[phone.node]:stored}})
    if(u.pathname.endsWith('/push')) {
      const body=JSON.parse(opts.body)
      assert.equal(body.library,'bbbbbbbbbbbb:alice2')
      assert.equal(body.events[0].id,event.id)
      stored++
      return Response.json({vector:{[phone.node]:1}})
    }
    if(u.pathname.endsWith('/pull')) return Response.json({events:[{...event,id:'bbbbbbbbbbbb:1',node:'bbbbbbbbbbbb',value:false}],more:false})
    if(u.pathname.endsWith('/file')) return new Response(new Uint8Array([5,4,3]))
    throw Error('unexpected path')
  })
  for(let i=0;i<2;i++) assert.equal(await relay(scope,()=>state,s=>state=s,async()=>true),true)
  assert.equal(stored,1)
  assert.equal(state.confirmed[phone.node],undefined)
  assert.equal(state.events.length,2)
  assert.equal((await audioCopy(scope,song)).size,3)
})
