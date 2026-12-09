import { App } from './core/App.js';
import { UI } from './ui/UI.js';
import { AudioDirector } from './audio/AudioDirector.js';
import { Showcase } from './showcase/Showcase.js';
import { mountWatermark } from './ui/watermark.js';
import './styles/ui.css';
import './styles/showcase.css';

const params = new URLSearchParams(location.search);
const showcase = params.has('showcase');
mountWatermark(document.getElementById('frame'), params);
const app = new App(document.getElementById('view'), {
  quality: params.get('q') || 'high',
  capture: showcase || params.has('capture'),
  showcase,
  autostart: params.has('autostart'),
  seek: params.has('t') ? parseFloat(params.get('t')) : null,
  cam: params.get('cam'),
  steer: params.has('steer') ? parseFloat(params.get('steer')) : undefined,
  auto: params.has('auto'),
});
if (!showcase) app.audio = new AudioDirector();
app.init();

if (showcase) {
  const tour = new Showcase(app);
  window.__pelican.showcase = tour;
  if (!params.has('capture')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'showcase-action';
    const start = () => {
      button.hidden = true;
      tour.play(() => {
        button.textContent = '重播 100 秒展示';
        button.hidden = false;
      });
    };
    button.addEventListener('click', start);
    document.getElementById('frame').append(button);
    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Space' || event.repeat || event.target === button) return;
      event.preventDefault();
      if (tour.request) {
        tour.pause();
        button.textContent = '继续播放';
        button.hidden = false;
      } else {
        start();
      }
    });
    start();
  }
} else {
  const ui = new UI(document.getElementById('ui'), app);
  ui.refresh();
  window.__pelican.ui = ui;
}
