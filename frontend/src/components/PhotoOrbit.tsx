import { useState } from 'react';
import type { CSSProperties } from 'react';
import type { ProjectFileOut } from '../types/api';

export default function PhotoOrbit({ files }: { files: ProjectFileOut[] }) {
  const [paused, setPaused] = useState(false);
  const photos = files.filter((file) => file.file_kind === 'room_photo').slice(0, 14);
  if (!photos.length) return null;
  return <div className={`photo-orbit ${paused ? 'is-paused' : ''}`} aria-label={`원본 방 사진 ${photos.length}장의 사진 링`}>
    <div className="photo-orbit-path" aria-hidden="true" />
    <div className="photo-orbit-camera"><div className="photo-orbit-ring">{photos.map((photo, index) => <a key={photo.id} href={photo.public_url} target="_blank" rel="noreferrer" aria-label={`원본 방 사진 ${index + 1} 새 탭에서 보기`} style={{ '--photo-angle': `${index * 360 / photos.length}deg` } as CSSProperties}><img src={photo.public_url} alt="" draggable={false} /><span>{String(index + 1).padStart(2, '0')}</span></a>)}</div></div>
    <button className="photo-orbit-pause" aria-label={paused ? '사진 링 움직임 재생' : '사진 링 움직임 멈추기'} aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? '▷' : 'Ⅱ'}</button>
    <div className="photo-orbit-caption" aria-hidden="true"><span>THE ROOM, IN FRAMES.</span><b>{String(files.filter((file) => file.file_kind === 'room_photo').length).padStart(2, '0')}<small> VIEWS</small></b></div>
  </div>;
}
