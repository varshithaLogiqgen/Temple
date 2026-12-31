const fs=require('node:fs')
const path=require('node:path')
const file=path.join(__dirname,'../.local/replies.mode')
function mode(){
  try {return fs.readFileSync(file,'utf8').trim()}
  catch(err){return err.code==='ENOENT'?'menu':'manual'}
}
if(require.main===module){
  const value=process.argv[2]
  if(value){
    if(!['auto','menu','manual'].includes(value)) throw Error('Choose auto, menu or manual')
    fs.writeFileSync(file,value,{mode:0o600})
  }
  console.log('Temple replies:',mode())
}
module.exports={mode}
