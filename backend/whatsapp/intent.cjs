// Local semantic matching only. Model output never supplies a fact or an action.
const examples=[
 ['1','What are the temple timings?'],
 ['1','When can we visit for darshan?'],
 ['1','How late can I come to the temple?'],
 ['2','How much does a pooja cost?'],
 ['2','Show the list of rituals and rates'],
 ['2','Which sevas are offered at the temple?'],
 ['3','I need a priest for a ceremony at home'],
 ['3','Can someone perform a ritual at my house?'],
 ['3','What are the charges for a home visit?'],
 ['4','How can I get in touch with someone?'],
 ['4','Where is the temple located?'],
 ['4','I need directions to the temple'],
 ['unknown','Is there parking at the temple?'],
 ['unknown','Can I bring food or get prasadam?'],
 ['unknown','Can I get a refund or cancel a booking?'],
 ['unknown','What is the dress code?']
]
let vectors, retryAfter=0
async function embed(input) {
  const response=await fetch('http://127.0.0.1:11434/api/embed',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(3500),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model:'nomic-embed-text:v1.5',input:input.map(s=>'clustering: '+s),keep_alive:'3m'})
  })
  if(!response.ok) throw Error('Local embedding unavailable')
  const {embeddings}=await response.json()
  if(embeddings.length!==input.length) throw Error('Missing embedding')
  return embeddings
}
async function classify(text) {
  if(Date.now()<retryAfter || text.length>200 || /[0-9@]|https?:/i.test(text)) return
  try {
    vectors??=embed(examples.map(([,phrase])=>phrase))
    const reference=await vectors
    const [q]=await embed([text])
    const scores=reference.map((v,i)=>({key:examples[i][0],score:v.reduce((n,x,j)=>n+x*q[j],0)}))
      .sort((a,b)=>b.score-a.score)
    const top=scores[0]
    if(top.key!=='unknown' && top.score>=0.74 && top.score-scores.find(r=>r.key!==top.key).score>=0.025)
      return top.key
  }catch{
    vectors=undefined
    retryAfter=Date.now()+60000
  }
}
module.exports={classify}
