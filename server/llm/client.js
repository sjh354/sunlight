import OpenAI from 'openai';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const names=['paper-summary','layout-translation','translate','explain','ask','summary','image-explanation'];
const presets=Object.fromEntries(names.map(name=>[name,JSON.parse(readFileSync(new URL(`./presets/${name}.json`,import.meta.url),'utf8'))]));
export function presetFingerprint(name){
  if(!presets[name])throw new Error('Unknown LLM preset');
  return createHash('sha256').update(JSON.stringify(presets[name])).digest('hex').slice(0,16);
}
export async function callLlm({preset,input,maxOutputTokens}){
  const config=presets[preset];if(!config)throw new Error('Unknown LLM preset');
  if(Array.isArray(input)&&input.some(message=>Array.isArray(message.content)&&message.content.some(part=>part.type==='input_file'||(part.type==='input_image'&&preset!=='image-explanation'))))throw new Error('Image or file input is not allowed for this preset');
  const client=new OpenAI({apiKey:process.env.OPENAI_API_KEY,maxRetries:0,timeout:60000});
  const response=await client.responses.create({model:process.env.OPENAI_MODEL||'gpt-6-luna',store:false,max_output_tokens:maxOutputTokens,reasoning:{effort:'none'},instructions:config.system_prompt,input,...(config.response_format?{text:{format:config.response_format}}:{})});
  if(response.status!=='completed')throw new Error(`LLM response incomplete: ${response.incomplete_details?.reason||response.status}`);
  if(response.output?.some(item=>item.type==='message'&&item.content?.some(part=>part.type==='refusal')))throw new Error('LLM response refused');
  const result=response.output_text?.trim();if(!result)throw new Error('LLM response empty');
  return config.response_format?JSON.parse(result):result;
}
