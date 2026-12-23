import { Arrow } from './RoomArchive';
import photo1 from '../assets/home/room-a-photo1.jpg';
import photo2 from '../assets/home/room-a-photo2.jpg';
import photo3 from '../assets/home/room-a-photo3.jpg';
import photo4 from '../assets/home/room-a-photo4.jpg';
import turn from '../assets/home/room-a-turn.mp4';
import roomA from '../assets/home/room-a-3d.jpg';
import roomB from '../assets/home/room-b-3d.jpg';

const COMPARED = [
  { key: 'A', name: '예시 방 A', size: '전용 18㎡ · 원룸 4.2 × 4.4m', image: roomA },
  { key: 'B', name: '예시 방 B', size: '전용 20㎡ · 원룸 5.0 × 4.1m', image: roomB },
];

type Props = { onSample: () => void; seeding: boolean; error: string | null; onCompare: () => void };

// 핵심 기능 두 가지(사진으로 3D 만들기, 두 방 비교)를 보여주는 소개 화면.
export default function HomeShowcase({ onSample, seeding, error, onCompare }: Props) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return <>
    <section className="show-screen" aria-labelledby="show-build-title">
      <div className="show-head">
        <p className="micro-label">PHOTO TO 3D</p>
        <h2 id="show-build-title">사진 몇 장이면, 방이 세워져요.</h2>
        <p>올린 사진으로 구조와 가구, 크기까지 3D로 만들어요.</p>
      </div>
      <div className="show-flow">
        <div className="show-photos">{[photo1, photo2, photo3, photo4].map((src, index) => <div className="show-photo" key={src}><img src={src} alt={`예시 방 사진 ${index + 1}`} /></div>)}</div>
        <span className="show-arrow" aria-hidden="true"><Arrow /></span>
        <div className="show-3d">
          <span className="show-tag">3D · 돌려 보기</span>
          <video src={turn} poster={roomA} autoPlay={!still} muted loop playsInline aria-label="사진으로 만든 3D 방이 회전하는 모습" />
        </div>
      </div>
      <div className="show-foot">
        <span role={error ? 'alert' : undefined} className={error ? 'show-error' : undefined}>{error ?? '직접 걸어보면 크기가 더 잘 느껴져요.'}</span>
        <button className="home-btn" onClick={onSample} disabled={seeding}>{seeding ? '샘플을 여는 중' : '샘플 방 걸어보기'}<Arrow /></button>
      </div>
    </section>
    <section className="show-screen" aria-labelledby="show-compare-title">
      <div className="show-head">
        <p className="micro-label">SIDE BY SIDE</p>
        <h2 id="show-compare-title">어느 방이 더 넓을까?</h2>
        <p>두 방을 같은 눈높이로 나란히 걸어보며 비교해요.</p>
      </div>
      <div className="show-pair">{COMPARED.map((room) => <figure key={room.key}>
        <div className="show-3d"><span className="show-tag">{room.key}</span><img src={room.image} alt={`${room.name}의 3D 모습`} /></div>
        <figcaption>{room.name}<small>{room.size}</small></figcaption>
      </figure>)}</div>
      <div className="show-foot">
        <span>키에 맞춘 눈높이로 함께 보기</span>
        <button className="home-btn fill" onClick={onCompare}>비교 시작하기<Arrow /></button>
      </div>
    </section>
  </>;
}
