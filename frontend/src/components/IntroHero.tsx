import { useEffect, useRef } from 'react';
import { Arrow } from './RoomArchive';
import BrandLogo from './BrandLogo';
import turn from '../assets/home/room-a-turn.mp4';
import poster from '../assets/home/room-a-3d.jpg';

const GLIDE_MS = 650;
// 휠 한 번으로 넘어가는 화면들. 순서대로 쌓여 있다.
const SCREENS = '.intro-hero, .show-screen, .archive-header';
const STEP_S = .22;
const START_S = .4; // 화면이 거의 멈춘 뒤부터 나타나기 시작한다.
const STEPS = '.show-head, .show-photos img, .show-arrow, .show-flow .show-3d, .show-pair figure, .show-foot > *, '
  + '.archive-header > *, .library-toolbar > *, .archive-side-left, .room-stage, .archive-side-right, .archive-grid-card';

type Props = { roomCount: number; onCreate: () => void };

// 홈 첫 화면. 스크롤한 만큼 문구가 물러나고, 뒤따르는 영역은 화면에 들어올 때 올라온다.
// 등장 효과의 translate에 영향받지 않는 문서상의 위치.
function layoutTop(element: HTMLElement) {
  let top = 0;
  for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
  return top;
}

export default function IntroHero({ roomCount, onCreate }: Props) {
  const ref = useRef<HTMLElement>(null);
  const glideRef = useRef<(top: number) => void>(() => {});

  // 화면과 화면 사이는 휠·스와이프 한 번으로 빠르게 넘어간다.
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let gliding = false;
    let lastWheel = 0;
    let momentum = false;
    let touchY: number | null = null;
    const jump = (top: number) => window.scrollTo({ top, behavior: 'instant' });
    const glide = (top: number) => {
      cancelAnimationFrame(frame);
      if (reduced) { jump(top); return; }
      const from = window.scrollY;
      const start = performance.now();
      gliding = true;
      const step = (now: number) => {
        const p = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
        jump(from + (top - from) * (1 - Math.pow(1 - p, 4)));
        if (p < 1) frame = requestAnimationFrame(step);
        else gliding = false;
      };
      frame = requestAnimationFrame(step);
    };
    glideRef.current = glide;
    const screenTops = () => [...document.querySelectorAll<HTMLElement>(SCREENS)].map(layoutTop);
    // 지금 위치와 방향에서 넘어가야 할 곳. 해당 없으면 null.
    // 화면보다 긴 구간(좁은 기기)은 건너뛰지 않고 평소처럼 스크롤한다.
    const destination = (delta: number) => {
      const tops = screenTops();
      const y = window.scrollY;
      const reach = window.innerHeight + 2;
      if (delta > 0) {
        const next = tops.find((top) => top > y + 2);
        return next !== undefined && next - y <= reach ? next : null;
      }
      if (delta < 0 && y <= tops[tops.length - 1] + 2) {
        const prev = tops.filter((top) => top < y - 2).pop();
        return prev !== undefined && y - prev <= reach ? prev : null;
      }
      return null;
    };
    const onWheel = (event: WheelEvent) => {
      const now = performance.now();
      const continued = now - lastWheel < 180;
      lastWheel = now;
      // 트랙패드 관성이 이어지는 동안에는 더 밀려 내려가지 않게 막는다.
      if (gliding || (momentum && continued)) { event.preventDefault(); return; }
      momentum = false;
      if (event.defaultPrevented || event.ctrlKey || document.querySelector('dialog[open]')) return;
      const top = destination(event.deltaY);
      if (top === null) return;
      event.preventDefault();
      momentum = true;
      glide(top);
    };
    const onTouchStart = (event: TouchEvent) => { touchY = event.touches.length === 1 ? event.touches[0].clientY : null; };
    const onTouchMove = (event: TouchEvent) => {
      if (gliding) { event.preventDefault(); return; }
      if (touchY === null || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const delta = touchY - event.touches[0].clientY;
      const top = destination(delta);
      if (top === null) return;
      event.preventDefault();
      if (Math.abs(delta) > 24) { touchY = null; glide(top); }
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  useEffect(() => {
    const hero = ref.current;
    const page = hero?.parentElement;
    if (!hero || !page) return;
    const onScroll = () => {
      const leave = Math.min(1, Math.max(0, window.scrollY / (hero.offsetHeight * .75)));
      hero.style.setProperty('--leave', String(leave));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // 아래 화면의 글자와 이미지는 화면에 들어올 때 하나씩 차례로 나타난다.
  // 방 목록은 불러온 뒤에 생기므로 방 개수가 바뀌면 대상을 다시 모은다.
  useEffect(() => {
    const page = ref.current?.parentElement;
    if (!page) return;
    const timers: number[] = [];
    // 같은 화면 안에서 위에서 몇 번째 줄인지. 높이가 같은 것들은 한 번에 나타난다.
    const rowInScreen = (target: HTMLElement) => {
      const screen = target.closest('.show-screen');
      const items = [...page.querySelectorAll<HTMLElement>(STEPS)]
        .filter((item) => item.closest('.show-screen') === screen)
        // 가운데 정렬된 화살표는 사진·3D 줄과 함께 나타나게 그 줄의 위치를 쓴다.
        .map((item) => {
          const box = item.matches('.show-arrow') ? item.parentElement! : item;
          return { item, top: layoutTop(box), height: item.offsetHeight };
        })
        .sort((x, y) => x.top - y.top);
      let row = -1;
      let limit = -Infinity;
      for (const { item, top, height } of items) {
        if (top >= limit) { row += 1; limit = top + Math.max(height / 2, 24) + 6; }
        if (item === target) break;
      }
      return Math.max(0, row);
    };
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const target = entry.target as HTMLElement;
        if (entry.isIntersecting && target.dataset.reveal === 'hidden') {
          target.style.transitionDelay = `${START_S + rowInScreen(target) * STEP_S}s`;
          target.dataset.reveal = 'shown';
          // 등장이 끝나면 지연을 지워 마우스 반응이 늦어지지 않게 한다.
          timers.push(window.setTimeout(() => { target.style.transitionDelay = ''; }, 3200));
        } else if (!entry.isIntersecting && entry.boundingClientRect.top > window.innerHeight) {
          // 위로 올라갔다가 다시 내려오면 처음처럼 다시 나타난다.
          target.style.transitionDelay = '';
          target.dataset.reveal = 'hidden';
        }
      });
    });
    page.querySelectorAll<HTMLElement>(STEPS).forEach((target) => {
      target.dataset.reveal ??= 'hidden';
      observer.observe(target);
    });
    return () => { observer.disconnect(); timers.forEach(window.clearTimeout); };
  }, [roomCount]);

  return <section className="intro-hero" ref={ref}>
    <div className="intro-hero-logo"><BrandLogo /></div>
    <button className="intro-hero-library" onClick={() => { const header = document.querySelector<HTMLElement>('.archive-header'); if (header) glideRef.current(layoutTop(header)); }}>내 방 보관함<span>{String(roomCount).padStart(2, '0')}</span><Arrow direction="down" /></button>
    <div className="intro-hero-copy">
      <div className="intro-hero-text">
      <p className="micro-label intro-hero-eyebrow"><span />YOUR SPACE, YOUR PACE.</p>
      <h1><span>눈여겨본 방들,</span><span>한 걸음 더 가까이.</span></h1>
      <div className="intro-hero-cta">
        <button className="home-btn fill" onClick={onCreate}>사진으로 3D 만들기<Arrow /></button>
      </div>
      </div>
      <div className="intro-hero-visual show-3d">
        <video src={turn} poster={poster} autoPlay={!window.matchMedia('(prefers-reduced-motion: reduce)').matches} muted loop playsInline aria-label="사진으로 만든 3D 방이 회전하는 모습" />
      </div>
    </div>
    <div className="intro-hero-hint">
      <button onClick={() => glideRef.current(ref.current?.offsetHeight ?? 0)}>SCROLL<b aria-hidden="true">↓</b></button>
    </div>
  </section>;
}
