// Subscribe to an existing session without modifying its configuration.
function subscribe(env,receive,Socket=WebSocket) {
  const url=new URL('/ws',env.WAHA_URL)
  url.protocol=url.protocol==='https:'?'wss:':'ws:'
  url.searchParams.set('session',env.WAHA_SESSION)
  url.searchParams.set('events','message')
  url.searchParams.append('events','message.any')
  url.searchParams.set('x-api-key',env.WAHA_API_KEY)
  let stopped=false, socket, retry, delay=2000
  function open() {
    socket=new Socket(url)
    socket.onopen=()=>{delay=2000;console.log('WAHA listener connected')}
    socket.onerror=()=>console.error('WAHA listener connection error')
    socket.onmessage=async ({data})=>{
      if(stopped || typeof data!=='string' || data.length>262144) return
      try {
        const event=JSON.parse(data)
        if(event?.session===env.WAHA_SESSION && (event.event==='message' ||
          (event.event==='message.any' && event.payload?.fromMe===true &&
            /^#(manual|auto)$/i.test(event.payload.body?.trim?.()))))
          await receive(event)
      } catch { console.error('WAHA event processing failed') }
    }
    socket.onclose=()=>{
      if(stopped) return
      console.error('WAHA listener disconnected')
      retry=setTimeout(open,delay)
      delay=Math.min(60000,delay*2)
    }
  }
  open()
  return ()=>{stopped=true;clearTimeout(retry);socket.close()}
}
module.exports={subscribe}
