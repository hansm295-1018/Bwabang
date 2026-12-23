import { ChangeEvent, FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import BrandLogo from '../components/BrandLogo';
import { Arrow } from '../components/RoomArchive';
import { EMPTY_INFO, InfoFields, toInfo } from '../components/RoomInfo';
import '../archive.css';
import '../project.css';

const ROOM_TYPES = ['오픈형 원룸', '분리형 원룸', '투룸', '행복주택', '오피스텔'];

/** 새 방의 정보와 사진을 한 번에 받는 화면. 제출하면 정보 정리와 3D 만들기까지 알아서 이어진다. */
export default function NewRoomPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [roomType, setRoomType] = useState(ROOM_TYPES[0]);
  const [areaM2, setAreaM2] = useState('20');
  const [memo, setMemo] = useState('');
  const [info, setInfo] = useState(EMPTY_INFO);
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    const picked = files.filter((file) => file.type.startsWith('image/'));
    setError(picked.length < files.length ? '사진이 아니거나 읽을 수 없는 파일은 뺐어요. JPG나 PNG로 넣어 주세요.' : null);
    setPhotos((prev) => [...prev, ...picked.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
    event.target.value = '';
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) { setError('방 이름을 입력해 주세요.'); return; }
    const area = areaM2.trim() ? Number(areaM2) : null;
    if (area !== null && (!Number.isFinite(area) || area <= 0)) { setError('전용면적은 0보다 큰 숫자로 입력해 주세요.'); return; }
    setStep('방을 담고 있어요'); setError(null);
    let roomId = '';
    try {
      roomId = (await api.createProject({ title: title.trim(), room_type: roomType, area_m2: area, memo: memo.trim() })).id;
      if (Object.values(info).some((value) => value.trim())) {
        setStep('동네 정보를 찾고 있어요');
        await api.saveRoomInfo(roomId, toInfo(info));
      }
      if (photos.length) {
        setStep('사진을 올리고 있어요');
        await api.uploadFiles(roomId, photos.map(({ file }) => file), 'room_photo');
        await api.startReconstruct(roomId);
      }
      // 뒤로 가기를 누르면 이 입력 화면이 아니라 보관함으로 간다
      navigate(photos.length ? '/' : `/rooms/${roomId}`, { replace: true, state: { roomId } });
    } catch (err) {
      if (roomId) await api.deleteProject(roomId).catch(() => {}); // 다시 누를 때 같은 방이 두 개 생기지 않게 되돌린다
      setError(err instanceof TypeError ? '연결이 끊겼어요. 인터넷을 확인하고 다시 눌러 주세요.' : err instanceof Error ? err.message : '방을 담지 못했어요.');
      setStep(null);
    }
  }

  return <div className="archive-page project-page new-room-page">
    <header className="archive-header">
      <BrandLogo />
      <nav aria-label="주 메뉴"><Link to="/">내 방 보관함</Link><span className="project-nav-current">새 방 담기</span></nav>
    </header>
    <main>
      <div className="project-breadcrumb"><Link to="/">← 내 방 보관함</Link><span>/</span><span>새 방 담기</span></div>
      <div className="new-room">
        <div><span className="micro-label">ADD TO YOUR ARCHIVE</span><h1>다음 공간을 담아볼까요?</h1><p>이름과 사진만 넣으면 3D 방을 만들어 드려요. 동네 정보는 나중에 넣어도 돼요.</p></div>
        {/* 이름만 치고 엔터를 눌렀을 때 덜 채운 채 제출되지 않게 한다 */}
        <form onSubmit={(event) => void handleCreate(event)} onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'file') event.preventDefault(); }}>
          <label>방 이름<input autoFocus type="text" placeholder="예: 군자역 햇살 좋은 원룸" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} /></label>
          <div className="new-room-row"><label>방 유형<select value={roomType} onChange={(event) => setRoomType(event.target.value)}>{ROOM_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label><label>전용면적 (m²)<input type="number" min="0.01" step="0.01" placeholder="예: 19.83" value={areaM2} onChange={(event) => setAreaM2(event.target.value)} /></label></div>
          {/* 접힌 칸에 잘못 적은 값이 있으면 브라우저가 알림을 띄우지 못해서 먼저 펼친다 */}
          <details onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
            <summary>동네 정보 (선택)<small>월세 시세, 편의시설, 햇빛을 알려 드려요. 나중에 방 화면에서 넣어도 돼요.</small></summary>
            <div className="info-form"><InfoFields form={info} onChange={setInfo} hint="예: 강남구 봉은사로48길 44" query={title.trim()} busy={!!step} onError={setError} /></div>
            <p>서울 주소만 돼요. 주소는 저장하지 않아요.</p>
          </details>
          <fieldset><legend>방 사진 <small>3~8장, 방 안이 서로 겹치게 찍은 사진이 좋아요.</small></legend>
            <label className="photo-drop"><input type="file" accept="image/*" multiple disabled={!!step} onChange={addPhotos} /><b>{photos.length ? `${photos.length}장 골랐어요` : '사진 고르기'}</b>{photos.length ? '더 넣으려면 다시 눌러 주세요' : '누르거나 여기로 끌어다 놓으세요'}</label>
            {photos.length > 0 && <ul className="photo-picked">{photos.map(({ url }, index) => <li key={url}><img src={url} alt={`고른 사진 ${index + 1}`} /><button type="button" disabled={!!step} aria-label={`사진 ${index + 1} 빼기`} onClick={() => { URL.revokeObjectURL(url); setPhotos((prev) => prev.filter((photo) => photo.url !== url)); }}>×</button></li>)}</ul>}
          </fieldset>
          <label>기억할 것들 (선택)<textarea placeholder="역에서의 거리, 마음에 든 점…" rows={3} value={memo} onChange={(event) => setMemo(event.target.value)} /></label>
          {error && <div className="archive-form-error" role="alert">{error}</div>}
          <button type="submit" className="archive-primary" disabled={!!step}><span role="status">{step ? `${step}…` : photos.length ? '3D 방 만들기' : '사진 없이 방만 담기'}</span><Arrow /></button>
        </form>
      </div>
    </main>
    <footer className="archive-footer"><span>SMALL ROOMS. BIG POSSIBILITIES.</span><span>봐방 © {new Date().getFullYear()}</span></footer>
  </div>;
}
