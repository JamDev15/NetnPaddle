import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../utils/api'

const formatTime = (value) => new Date(value).toLocaleString('en-PH', {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
function asBytes(key) {
  const raw = atob(key.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-key.length%4)%4))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

function initialSoundPreference() {
  try { return localStorage.getItem('adminNotificationSound') !== 'off' } catch { return true }
}

export default function AdminNotifications() {
  const [soundEnabled,setSoundEnabled]=useState(initialSoundPreference)
  const [soundReady,setSoundReady]=useState(false)
  const audioRef=useRef(null)
  const soundRef=useRef(soundEnabled)
  const seenRef=useRef(null)
  const loadingRef=useRef(false)

  const unlockSound=useCallback(async()=>{
    if (!soundRef.current) return false
    try {
      const Audio=window.AudioContext || window.webkitAudioContext
      if (!Audio) return false
      if (!audioRef.current || audioRef.current.state==='closed') audioRef.current=new Audio()
      if (audioRef.current.state==='suspended' || audioRef.current.state==='interrupted') await audioRef.current.resume()
      const ready=audioRef.current.state==='running'
      setSoundReady(ready)
      return ready
    } catch { setSoundReady(false); return false }
  },[])

  const playSound=useCallback(()=>{
    const ctx=audioRef.current
    if (!soundRef.current || !ctx || ctx.state!=='running') return false
    try {
      const start=ctx.currentTime
      for (const [frequency,offset] of [[659.25,0],[880,0.16],[1046.5,0.32]]) {
        const oscillator=ctx.createOscillator()
        const gain=ctx.createGain()
        oscillator.type='sine'
        oscillator.frequency.value=frequency
        gain.gain.setValueAtTime(0.001,start+offset)
        gain.gain.exponentialRampToValueAtTime(0.16,start+offset+0.025)
        gain.gain.exponentialRampToValueAtTime(0.001,start+offset+0.19)
        oscillator.connect(gain)
        gain.connect(ctx.destination)
        oscillator.start(start+offset)
        oscillator.stop(start+offset+0.20)
      }
      return true
    } catch { return false }
  },[])

  useEffect(()=>{
    const activate=()=>{ if (soundRef.current) unlockSound() }
    window.addEventListener('pointerdown',activate)
    window.addEventListener('keydown',activate)
    return ()=>{
      window.removeEventListener('pointerdown',activate)
      window.removeEventListener('keydown',activate)
      const ctx=audioRef.current
      audioRef.current=null
      if(ctx && ctx.state!=='closed') ctx.close().catch(()=>{})
    }
  },[unlockSound])

  async function toggleSound(){
    const next=!soundEnabled
    soundRef.current=next
    setSoundEnabled(next)
    try { localStorage.setItem('adminNotificationSound',next?'on':'off') } catch {}
    if (next) {
      if (await unlockSound()) playSound()
    }
  }

  async function testSound(){
    if (!soundRef.current) return
    if (await unlockSound()) playSound()
  }

  const [open,setOpen]=useState(false)
  const [items,setItems]=useState([])
  const [unread,setUnread]=useState(0)
  const [status,setStatus]=useState('')
  const [enabled,setEnabled]=useState(false)
  const [busy,setBusy]=useState(false)
  const [loaded,setLoaded]=useState(false)
  const supportsPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
  const load=useCallback(async()=>{
    if (loadingRef.current) return
    loadingRef.current=true
    try {
      const result=await api.adminGet('/notifications/')
      const notifications=result.notifications || []
      const seen=seenRef.current
      if (seen && notifications.some(item=>!item.readAt && !seen.has(item.id)) && document.visibilityState==='visible') {
        playSound()
      }
      seenRef.current=new Set(notifications.map(item=>item.id))
      setItems(notifications)
      setUnread(result.unread || 0)
      setLoaded(true)
    } catch { setLoaded(false) }
    finally { loadingRef.current=false }
  },[playSound])
  useEffect(()=>{
    load()
    const interval=setInterval(load,10000)
    const focus=()=>load()
    window.addEventListener('focus',focus)
    return ()=>{clearInterval(interval);window.removeEventListener('focus',focus)}
  },[load])
  useEffect(()=>{
    if (!supportsPush || (ios && !installed)) return
    let active=true
    navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready)
      .then(reg=>reg.pushManager.getSubscription()).then(async sub=>{
        if (!sub || Notification.permission!=='granted') return
        await api.adminPost('/notifications/subscribe',sub.toJSON())
        if(active)setEnabled(true)
      }).catch(()=>{})
    return ()=>{active=false}
  },[supportsPush,ios,installed])
  async function enable() {
    if (!supportsPush || (ios && !installed)) {setStatus('On iPhone, open this admin page from the Home Screen app on iOS 16.4 or later.');return}
    setBusy(true);setStatus('')
    try {
      // Ask permission directly from this tap, before any network work.
      const permission = await Notification.requestPermission()
      if(permission!=='granted') throw new Error('Permission not granted. Check iPhone notification settings.')
      const cfg = await api.adminGet('/notifications/push-config')
      if (!cfg.enabled) throw new Error('Phone notifications are not configured on the server yet.')
      await navigator.serviceWorker.register('/sw.js')
      const reg=await navigator.serviceWorker.ready
      let sub=await reg.pushManager.getSubscription()
      if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:asBytes(cfg.publicKey)})
      await api.adminPost('/notifications/subscribe', sub.toJSON())
      setEnabled(true);setStatus('Phone notifications enabled.')
    } catch(e){setStatus(e.message || 'Could not enable notifications. Please try again.')} finally{setBusy(false)}
  }
  async function disable(){
    setBusy(true);setStatus('')
    try{
      const reg=await navigator.serviceWorker.ready
      const sub=await reg.pushManager.getSubscription()
      if(sub){await api.adminPost('/notifications/unsubscribe',{endpoint:sub.endpoint});await sub.unsubscribe()}
      setEnabled(false);setStatus('Phone notifications disabled on this device.')
    }catch(e){setStatus(e.message || 'Could not disable notifications.')}finally{setBusy(false)}
  }
  async function readAll(){
    try{await api.adminPost('/notifications/read-all',{});await load()}catch{setStatus('Could not mark notifications as read.')}
  }
  async function sendTest(){
    setBusy(true)
    try{await api.adminPost('/notifications/test',{});setStatus('Test alert queued; check your phone.');await load()}catch(e){setStatus(e.message || 'Test failed.')}finally{setBusy(false)}
  }
  return <>
    <button onClick={()=>{setOpen(true);load()}} className="relative min-h-11 min-w-11 p-2 rounded-xl text-brand-navy hover:bg-gray-100" aria-label={`Notifications, ${unread} unread`}>
      <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></svg>
      {unread>0 && <span className="absolute top-0 right-0 min-w-5 h-5 px-1 bg-brand-pink text-white text-[10px] font-bold flex items-center justify-center rounded-full">{unread>99?'99+':unread}</span>}
    </button>
    {open && <div className="admin-dialog fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-2 sm:p-4" onClick={()=>setOpen(false)}>
      <section role="dialog" aria-modal="true" aria-label="Notifications" className="admin-dialog-panel w-full max-w-lg bg-white rounded-2xl shadow-xl max-h-[85dvh] overflow-y-auto" onClick={e=>e.stopPropagation()}>
        <div className="sticky top-0 z-10 bg-white border-b p-4 flex items-center justify-between gap-2">
          <div><h2 className="font-black text-brand-navy text-lg">Notifications</h2><p className="text-xs text-gray-500">{unread} unread</p></div>
          <button aria-label="Close notifications" onClick={()=>setOpen(false)} className="p-3 text-xl text-gray-500">×</button>
        </div>
        <div className="p-4 border-b">
          <p className="font-bold text-brand-navy text-sm">Phone alerts</p>
          <p className="text-xs text-gray-500 mt-1">Receive booking, payment, reschedule and cancellation alerts.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={enabled?disable:enable} disabled={busy} className="bg-brand-pink text-white rounded-lg px-4 py-3 font-semibold text-sm disabled:opacity-50">{enabled?'Disable on this device':'Enable notifications'}</button>
            {enabled && <button onClick={sendTest} disabled={busy} className="bg-gray-100 text-brand-navy rounded-lg px-4 py-3 font-semibold text-sm">Send test alert</button>}
          </div>
          {status&&<p role="status" className="text-xs text-gray-600 mt-2 break-words">{status}</p>}
        </div>
        <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-bold text-brand-navy text-sm">Dashboard alert sound</p>
            <p className="text-xs text-gray-500 mt-1">{soundEnabled?(soundReady?'On — plays for new alerts while this page is open.':'On — tap Test sound to activate audio on this device.'):'Off — new alerts will be silent on this dashboard.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={toggleSound} aria-pressed={soundEnabled} className="bg-gray-100 text-brand-navy rounded-lg px-4 py-3 font-semibold text-sm">{soundEnabled?'Sound on':'Sound off'}</button>
            <button onClick={testSound} disabled={!soundEnabled} className="bg-gray-100 text-brand-navy rounded-lg px-4 py-3 font-semibold text-sm disabled:opacity-50">Test sound</button>
          </div>
        </div>
        <div className="p-4 flex justify-end"><button onClick={readAll} disabled={!unread} className="text-brand-pink text-sm font-semibold disabled:opacity-40">Mark all as read</button></div>
        {!loaded ? <p className="p-6 text-center text-gray-500 text-sm">Notifications unavailable. Please try again.</p> : !items.length ? <p className="p-6 text-center text-gray-500 text-sm">No notifications yet.</p> :
        <ul className="divide-y">{items.map(item=><li key={item.id} className={`p-4 ${item.readAt?'':'bg-pink-50'}`}><p className="font-semibold text-brand-navy text-sm">{item.title}</p><p className="text-sm break-words text-gray-600 mt-1">{item.message}</p><p className="text-xs text-gray-400 mt-2">{formatTime(item.createdAt)}</p></li>)}</ul>}
      </section>
    </div>}
  </>
}
