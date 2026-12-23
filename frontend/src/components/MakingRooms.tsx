import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { ProjectDetailOut, ProjectSummaryOut } from '../types/api';
import { Arrow } from './RoomArchive';

const isMaking = (status: string) => status === 'queued' || status === 'processing';

function describe({ status, latest_job }: ProjectDetailOut): [string, string] {
  if (status === 'queued') return ['차례를 기다리고 있어요', '차례가 되면 자동으로 시작해요. 창을 닫아도 괜찮아요.'];
  if (status === 'processing') return ['3D 방을 만들고 있어요', `${latest_job?.stage_message ?? '사진을 살펴보는 중'} · 몇 분 걸려요. 창을 닫아도 계속 만들어져요.`];
  if (status === 'ready') return ['3D 방이 완성됐어요', '이제 눈높이로 둘러볼 수 있어요.'];
  return ['3D 방을 만들지 못했어요', '사진을 확인하고 다시 만들어 주세요.'];
}

/** 만드는 중인 방의 진행률을 보여 주고, 지켜보던 방이 끝나면 결과를 알린다. */
export default function MakingRooms({ rooms, onChange }: { rooms: ProjectSummaryOut[]; onChange: () => void }) {
  const [watched, setWatched] = useState<ProjectDetailOut[]>([]);
  const making = rooms.filter((room) => isMaking(room.status)).map((room) => `${room.id} ${room.status}`).join();

  useEffect(() => {
    if (!making) return;
    const listed = making.split(',').map((item) => item.split(' '));
    let cancelled = false;
    async function poll() {
      try {
        const latest = await Promise.all(listed.map(([id]) => api.getProject(id)));
        if (cancelled) return;
        setWatched((prev) => [...latest, ...prev.filter((room) => !latest.some((next) => next.id === room.id))]);
        if (latest.some((room, index) => room.status !== listed[index][1])) onChange();
      } catch { if (!cancelled) onChange(); /* 그사이 삭제된 방일 수 있어 목록을 새로 받는다 */ }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [making, onChange]);

  const shown = watched.filter((room) => rooms.some((item) => item.id === room.id));
  if (!shown.length) return null;
  return <section className="making-rooms" aria-label="3D 생성 현황">{shown.map((room) => {
    const [headline, detail] = describe(room);
    const progress = room.latest_job?.progress ?? 0;
    return <article key={room.id} className={`making-room is-${room.status}`}>
      <div><h2 role="status">{room.title} · {headline}</h2><p>{detail}</p></div>
      {isMaking(room.status)
        ? <div className="making-progress"><div role="progressbar" aria-label={`${room.title} 3D 생성 진행률`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ transform: `scaleX(${progress / 100})` }} /></div><b>{progress}%</b></div>
        : <Link className="archive-primary" to={`/rooms/${room.id}`}>{room.status === 'ready' ? '3D로 둘러보기' : '다시 만들러 가기'}<Arrow /></Link>}
    </article>;
  })}</section>;
}
