export function queueQuery(params:Pick<URLSearchParams,'get'>){
  const query=new URLSearchParams();
  for(const key of ['market','queueCountry','q','state','view','offset']){
    const value=params.get(key);
    if(value)query.set(key,value);
  }
  return query.size?'?'+query.toString():'';
}
