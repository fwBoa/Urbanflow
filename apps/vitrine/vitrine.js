const parties=[...document.querySelectorAll('main>section')],haut=document.getElementById('haut'),lignes=document.getElementById('lignes');
const scenes=parties.filter(s=>s.classList.contains('moment')).map(s=>({image:s.querySelector('picture').style,voile:s.querySelector('.voile').style,p:0}));
const [boutonMetro,boutonFin]=document.querySelectorAll('[data-principal]');
const empile=matchMedia('(min-width:600px) and (min-height:501px) and (min-aspect-ratio:1001/1000) and (hover:hover) and (pointer:fine)');
// Sur téléphone, le logo part avec la page : il n'y a alors rien à suivre.
const libre=matchMedia('(max-width:599px),(max-height:500px)'),doux=matchMedia('(prefers-reduced-motion:reduce)');

// Les positions se mesurent une fois, puis à chaque changement de taille : rien n'est relu pendant le défilement.
let h,tops,milieuMetro,milieuFin,prevu=0;
const milieu=(bouton,partie)=>{const b=bouton.getBoundingClientRect();return b.top+b.height/2-partie.getBoundingClientRect().top};
const mesurer=()=>{
  h=innerHeight;let y=0;tops=parties.map(s=>{const t=y;y+=s.offsetHeight;return t});
  milieuMetro=milieu(boutonMetro,parties[0]);milieuFin=milieu(boutonFin,parties.at(-1));suivre();
};
const suivre=()=>{
  prevu=0;if(libre.matches)return;
  const y=scrollY,i=tops.findLastIndex(t=>t-y<=40),partie=parties[Math.max(0,i)],clair=partie.dataset.ton==='clair';
  haut.classList.toggle('clair',clair);haut.classList.toggle('fond',partie.id==='region');
  // Le bouton du haut s'efface tant que le grand bouton est à l'écran : une seule invitation à la fois.
  const metro=empile.matches?Math.min(tops[1]-y,h)>milieuMetro:milieuMetro-y>60;
  haut.classList.toggle('discret',metro||tops.at(-1)-y+milieuFin<h);
  scenes.forEach((s,k)=>{
    const p=empile.matches?Math.min(1,Math.max(0,1-(tops[k+1]-y)/h)):0;if(p===s.p)return;s.p=p;
    s.voile.opacity=p*.42;s.image.transform=p&&!doux.matches?`translateY(${-p*5}%)`:'';
  });
};
addEventListener('scroll',()=>{prevu||=requestAnimationFrame(suivre)},{passive:true});
addEventListener('resize',mesurer);document.fonts.ready.then(mesurer);mesurer();

new IntersectionObserver((e,o)=>e[0].isIntersecting&&(lignes.classList.add('vue'),o.disconnect()),{threshold:.3}).observe(lignes);
new IntersectionObserver(e=>document.documentElement.classList.toggle('bas',e.at(-1).isIntersecting)).observe(parties.at(-1));
// La première scène passe d'abord ; les autres se préparent ensuite, avant qu'on y arrive.
addEventListener('load',()=>document.querySelectorAll('img[loading]').forEach(i=>{i.loading='eager';i.decode().catch(()=>{})}));
