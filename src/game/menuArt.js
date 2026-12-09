// Small enamel-sign illustrations. The HUD and WebGL atlas draw the same shapes.
const gold='#eeb656', cream='#fff0c6', green='#719950', red='#cb5345', dark='#563b35',
  teal='#437e7c', white='#fff8e4', plum='#8d5277', ink='#473f39';
export const dishes = {
  burger: [
    [gold,'M3 11C4 2 19 1 21 11Z'],[cream,'M7 8l1-1m3-1 1-.4m3.5 1 .9.5','line'],
    [green,'M2 12q2-2 4 0t4 0t4 0t4 0q2-2 4 0l-2 2H4Z'],[dark,'M3 14h18l-1 3H4Z'],
    [gold,'M4 16l7 2 3-2h6l-1 4Q12 22 5 20Z']],
  pizza: [
    [gold,'M3 6Q11 1 21 6L9 22Z'],[cream,'M5 7q7-3 14 0l-9 12Z'],
    [red,'M8 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 12a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0'],
    [green,'M8 13q4 0 2 3q-2 0-2-3'],['#c48a4a','M3 6q9-5 18 0','line']],
  ramen: [
    [dark,'M12 10l8-8m-6 9 8-7','line'],[cream,'M3 12q1-7 6-5q6-4 12 5Z'],
    [green,'M5 10q2-5 5-3l-2 5Z'],[white,'M13 10q-1-6 3-6t2 7Z'],[gold,'M14 8a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0'],
    [red,'M2 12h20q-2 7-8 8h-4q-6-1-8-8Z'],[cream,'M4 14h16','line'],[dark,'M9 20h6v1H9Z']],
  coffee: [
    [gold,'M3 19q9-2 18 0q-2 3-10 3q-7 0-8-3Z'],[teal,'M16 9q7-1 5 4q-2 4-6 3','line'],
    [teal,'M4 8q6-2 13 0v5q-1 6-6 6q-6 0-7-6Z'],[dark,'M4 8q6-4 13 0q-5 4-13 0Z'],
    [cream,'M7 8q2-2 4 0q2-2 3-1q0 2-3 3Z'],[gold,'M8 5q-2-1 0-3m4 3q-1-1 1-3','line']],
  taco: [
    [gold,'M2 17Q4 1 12 3q8 0 10 14q-9 6-20 0Z'],[dark,'M3 16q2-10 8-10q8-1 10 11Z'],
    [green,'M3 15q-1-4 3-4q-1-4 3-3q2-4 5-1q3-3 4 1q5 0 3 7Z'],
    [red,'M6 11l3-3 3 3-2 3Zm8-2 3-1 2 3-3 2Z'],[gold,'M2 17q8-10 19-5q-1 10-12 8Z'],
    ['#b8763f','M7 17l1-.5m4 0 1-1m4-1h.7','line']],
  flatbread: [
    [gold,'M2 14q0-5 9-7l9-2 2 6q-4 7-16 9Z'],[cream,'M3 14q3-5 16-7l1 3q-5 6-15 8Z'],
    [red,'M7 13l3-2 2 1-2 3Zm7-4 3-1 1 2-3 2Z'],[green,'M6 12q-2-6 4-4q0 4-4 4Zm7 1q1-5 6-4q-2 4-6 4Z'],
    [dark,'M10 10a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0']],
  dumplings: [
    [teal,'M2 14q8-5 20 0v4q-9 6-20 0Z'],[gold,'M3 16q8 4 18 0','line'],
    [cream,'M8 11q1-4 5-7l2 2 2-1 3 4q1 4-5 5Z'],[white,'M3 15q0-3 3-5l3-3 2 2 2-1 3 5q-3 5-13 2Z'],
    ['#c89768','M6 13l3-4m1 5 1-4m3 2-1-2','line'],[green,'M15 17q3-4 5-3q-1 4-5 3Z']],
  gelato: [
    [gold,'M5 12h14l-6 10h-2Z'],['#b6744b','M8 14l6 5m2-5-5 5','line'],
    [plum,'M10 9q-2-6 4-7q6-1 6 6l-2 3Z'],['#e4979f','M3 11q0-6 6-6q5 0 6 6l-3 3-3-1-3 1Z'],
    [cream,'M6 8q1-2 3-1','line'],[green,'M13 3q-1-3 4-3q0 3-4 3Z']],
};
export function dishSVG(id) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round">'+dishes[id].map(([color,d,mode])=>
    '<path d="'+d+'" fill="'+(mode?'none':color)+'" stroke="'+(mode?color:ink)+'" stroke-width="'+(mode?1:.52)+'"/>').join('')+'</svg>';
}
export function drawDish(ctx,id,x,y,size) {
  ctx.save();ctx.translate(x-size/2,y-size/2);ctx.scale(size/24,size/24);
  ctx.lineJoin=ctx.lineCap='round';
  for(const [color,d,mode] of dishes[id]){
    const path=new Path2D(d);
    if(!mode){ctx.fillStyle=color;ctx.fill(path);}
    ctx.strokeStyle=mode?color:ink;ctx.lineWidth=mode?1:.52;ctx.stroke(path);
  }
  ctx.restore();
}
