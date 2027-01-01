const haut=document.getElementById('haut'),parties=[...document.querySelectorAll('main>section')],region=document.getElementById('region');
const scenes=parties.filter(s=>s.classList.contains('moment')).map(s=>({image:s.querySelector('picture'),voile:s.querySelector('.voile'),suivante:s.nextElementSibling}));
const doux=matchMedia('(prefers-reduced-motion:reduce)'),empile=matchMedia('(min-width:761px) and (min-aspect-ratio:1001/1000),(max-width:760px) and (min-height:761px)');
const suivre=()=>{
  prevu=0;const h=innerHeight;let ton='sombre';
  for(const s of parties)if(s.getBoundingClientRect().top<=40)ton=s.dataset.ton||'sombre';
  haut.classList.toggle('clair',ton==='clair');
  haut.classList.toggle('fond',region.getBoundingClientRect().top<=40&&ton==='sombre');
  // Le bouton du haut s'efface tant que le grand bouton est à l'écran : une seule invitation à la fois.
  haut.classList.toggle('discret',[...document.querySelectorAll('[data-principal]')].some(b=>{const r=b.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,Math.min(h-2,r.y+r.height/2));return r.top<h&&r.bottom>60&&b.contains(e)}));
  for(const {image,voile,suivante} of scenes){const p=empile.matches?Math.min(1,Math.max(0,1-suivante.getBoundingClientRect().top/h)):0;
    voile.style.opacity=(p*.42).toFixed(3);image.style.transform=p&&!doux.matches?`translateY(${(-p*5).toFixed(2)}%)`:''}
};
let prevu=0;const demander=()=>{prevu||=requestAnimationFrame(suivre)};
addEventListener('scroll',demander,{passive:true});addEventListener('resize',demander);suivre();
const lignes=document.getElementById('lignes');new IntersectionObserver((e,o)=>e[0].isIntersecting&&(lignes.classList.add('vue'),o.disconnect()),{threshold:.3}).observe(lignes);
