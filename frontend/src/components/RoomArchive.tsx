import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectSummaryOut } from '../types/api';

export const ROOM_STATUS: Record<string, string> = {
  draft: '3D 생성 전', queued: '생성을 기다리는 중', processing: '공간을 만드는 중',
  ready: '3D 둘러보기 가능', failed: '다시 생성해 주세요',
};

export function Arrow({ direction = 'right' }: { direction?: 'right' | 'up' | 'down' }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ transform: `rotate(${direction === 'up' ? -90 : direction === 'down' ? 90 : 0}deg)` }}><path d="M4 12h15M13 5l7 7-7 7" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

export function RoomImage({ room }: { room: ProjectSummaryOut }) {
  return room.thumbnail_url
    ? <img src={room.thumbnail_url} alt={room.title} loading="lazy" draggable={false} />
    : <div className="room-image-placeholder"><svg width="140" height="140" viewBox="0 0 140 140" fill="none" aria-hidden="true"><path d="m24 48 46-26 46 26v48l-46 26-46-26V48Zm0 0 46 26 46-26M70 74v48M47 61V35m23 39 23-13v48" stroke="currentColor" strokeWidth="1" /></svg><span>사진으로 채워질 공간</span></div>;
}

type Props = {
  rooms: ProjectSummaryOut[];
  activeIndex: number;
  onSelect: (index: number) => void;
  compareIds: string[];
  onCompare: (id: string) => void;
  onDelete: (id: string) => void;
};

export default function RoomArchive({ rooms, activeIndex, onSelect, compareIds, onCompare, onDelete }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const touchStart = useRef<number | null>(null);
  const lastWheel = useRef(0);
  const wheelTotal = useRef(0);
  const active = rooms[activeIndex];

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      const direction = event.deltaY > 0 ? 1 : -1;
      const next = activeIndex + direction;
      if (next < 0 || next >= rooms.length) return;
      // 보관함이 화면에 다 올라오기 전에는 페이지 스크롤을 가로채지 않는다.
      const box = stage.getBoundingClientRect();
      if (box.top < -1 || box.bottom > window.innerHeight + 1) return;
      event.preventDefault();
      const now = performance.now();
      if (now - lastWheel.current < 620) return;
      wheelTotal.current += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (Math.abs(wheelTotal.current) < 32) return;
      wheelTotal.current = 0;
      lastWheel.current = now;
      onSelect(next);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [activeIndex, rooms.length, onSelect]);

  if (!active) return null;

  return <section className="room-experience" aria-label="입체 보관함">
    <div className="archive-side archive-side-left">
      <span className="micro-label">YOUR NEXT CHAPTER</span>
      <p className="archive-counter"><b>{String(activeIndex + 1).padStart(2, '0')}</b><span>/ {String(rooms.length).padStart(2, '0')}</span></p>
      <div className="side-rule" />
      <p className="side-note">사진 속 공간을,<br />나의 다음 공간으로.</p>
      <span className="scroll-hint"><span>↕</span> 스크롤해서 둘러보세요</span>
    </div>

    <div ref={stageRef} className="room-stage" tabIndex={0} role="region" aria-roledescription="캐러셀" aria-label="방 사진. 위아래 방향키 또는 스크롤로 선택"
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        let next = activeIndex;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next++;
        else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next--;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = rooms.length - 1;
        else return;
        event.preventDefault();
        onSelect(Math.max(0, Math.min(rooms.length - 1, next)));
      }}
      onTouchStart={(event) => { touchStart.current = event.touches[0].clientY; }}
      onTouchEnd={(event) => {
        if (touchStart.current === null) return;
        const delta = touchStart.current - event.changedTouches[0].clientY;
        if (Math.abs(delta) > 45) onSelect(Math.max(0, Math.min(rooms.length - 1, activeIndex + (delta > 0 ? 1 : -1))));
        touchStart.current = null;
      }}>
      <div className="room-stage-orbit">
        {rooms.map((room, index) => {
          const distance = index - activeIndex;
          const selected = distance === 0;
          return <article key={room.id} className={`orbit-card ${selected ? 'is-active' : ''}`} aria-hidden={Math.abs(distance) > 2}
            style={{ transform: `translate3d(-50%, calc(-50% + ${distance * 169}px), ${-Math.abs(distance) * 170}px) rotateX(${-distance * 21}deg) rotateZ(${distance * 2.4}deg)`, zIndex: 10 - Math.abs(distance), opacity: Math.abs(distance) > 2 ? 0 : 1, visibility: Math.abs(distance) > 2 ? 'hidden' : 'visible' }}>
            <div className="orbit-image"><RoomImage room={room} /><span className="photo-count">{String(index + 1).padStart(2, '0')} / {room.file_count} PHOTOS</span><span className="image-status"><i className={room.status === 'ready' ? 'is-ready' : ''} />{ROOM_STATUS[room.status]}</span></div>
            <div className="orbit-caption"><div><span>{room.room_type}</span><h3>{room.title}</h3></div><b>{room.area_m2 ?? '—'}<small> m²</small></b></div>
            {selected ? <Link className="orbit-open" to={`/rooms/${room.id}`} aria-label={`${room.title} 열기`} /> : Math.abs(distance) <= 2 && <button className="orbit-select" onClick={() => onSelect(index)} tabIndex={-1} aria-label={`${room.title} 선택`} />}
          </article>;
        })}
      </div>
      <div className="stage-gradient stage-gradient-top" /><div className="stage-gradient stage-gradient-bottom" />
    </div>

    <div className="archive-side archive-side-right">
      <div className="selected-room" key={active.id}>
        <span className="micro-label">A SPACE TO CALL YOURS</span>
        <p className="selected-type">{active.room_type}</p>
        <p className="selected-area">{active.area_m2 ?? '—'}<span>m²</span></p>
        <p className="selected-area-caption">전용면적{active.area_m2 ? ` · 약 ${(active.area_m2 / 3.3058).toFixed(1)}평` : ' 미입력'}</p>
        <h2>{active.title}</h2>
        {active.memo && <p className="selected-memo">{active.memo}</p>}
        <Link className="archive-primary" to={`/rooms/${active.id}`}>{active.status === 'ready' ? '3D로 공간 둘러보기' : '방 자세히 보기'}<Arrow /></Link>
        <button className={`compare-text ${compareIds.includes(active.id) ? 'is-selected' : ''}`} onClick={() => onCompare(active.id)}>{compareIds.includes(active.id) ? '✓ 비교함에 담았어요' : '+ 이 방 비교하기'}</button>
        <button className="remove-room" onClick={() => onDelete(active.id)}>보관함에서 삭제</button>
      </div>
      <div className="archive-controls"><button onClick={() => onSelect(activeIndex - 1)} disabled={activeIndex === 0} aria-label="이전 방"><Arrow direction="up" /></button><span>{String(activeIndex + 1).padStart(2, '0')}</span><button onClick={() => onSelect(activeIndex + 1)} disabled={activeIndex === rooms.length - 1} aria-label="다음 방"><Arrow direction="down" /></button></div>
    </div>
    <span className="sr-only" role="status" aria-live="polite">{activeIndex + 1}번째 방, 전체 {rooms.length}개. {active.title}, 전용 {active.area_m2 ?? '미입력'} 제곱미터</span>
  </section>;
}
