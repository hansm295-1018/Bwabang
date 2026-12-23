import { Dispatch, FormEvent, ReactNode, SetStateAction, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { RoomInfoOut, RoomPlace } from '../types/api';

const FACINGS = ['남', '남동', '남서', '동', '서', '북동', '북서', '북'];
const DAY_START = 5 * 60, DAY_LENGTH = 15 * 60; // 햇빛 막대는 5시부터 20시까지
const percent = (minutes: number) => `${(minutes / DAY_LENGTH) * 100}%`;
const hour = (minutes: number) => `${Math.round(minutes / 60)}시`;

type Postcode = new (options: { oncomplete: (data: { roadAddress: string; autoRoadAddress: string }) => void; width: string; height: string }) => { embed: (element: HTMLElement, options?: { q?: string }) => void };
declare global { interface Window { kakao?: { Postcode?: Postcode } } }

/** 카카오 우편번호 찾기. 키가 필요 없고, 지번으로 찾아도 도로명주소를 준다. 누를 때만 불러온다. */
function loadPostcode() {
  return new Promise<Postcode>((resolve, reject) => {
    const done = () => window.kakao?.Postcode ? resolve(window.kakao.Postcode) : reject(new Error('주소 찾기를 열지 못했어요. 도로명주소를 직접 넣어 주세요.'));
    if (window.kakao?.Postcode) return done();
    const script = document.createElement('script');
    script.src = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
    script.onload = script.onerror = done;
    document.head.append(script);
  });
}

function InfoTable({ title, basis, empty, children }: { title: string; basis: string; empty: string | false; children: ReactNode }) {
  return <table className="info-table"><caption>{title} <small>{basis}</small></caption><tbody>{empty ? <tr><td className="is-empty">{empty}</td></tr> : children}</tbody></table>;
}

function Distance({ place, note }: { place: RoomPlace; note?: string }) {
  return <tr>
    <th scope="row">{place.name}<small><i className={place.meters !== null && place.meters <= 300 ? 'is-near' : ''} />{place.word}</small></th>
    <td>{place.meters === null ? <b className="is-none">1km 밖</b> : <b>{place.meters}<span>m</span></b>}{note && <small>{note}</small>}</td>
  </tr>;
}

/** 집 종류마다 월세 중간값과 가운데 절반의 범위. 이 방 월세는 같은 눈금 위에 세로줄로 겹친다. */
function RentTable({ rents, rent }: Pick<RoomInfoOut, 'rents' | 'rent'>) {
  const kinds = rents?.kinds ?? [];
  const ends = [...kinds.flatMap(({ low, high }) => [low, high]), ...(rent ? [rent] : [])];
  const low = Math.min(...ends) - 10, scale = Math.max(...ends) + 10 - low;
  const at = (value: number) => `${((value - low) / scale) * 100}%`;
  return <InfoTable title="월세" basis="2026년 새 계약" empty={!kinds.length && (rents ? '비슷한 계약이 적어서 계산하지 않았어요' : '주소를 넣으면 볼 수 있어요')}>
    {kinds.map((kind) => <tr key={kind.name} className="info-bar">
      <th scope="row">{kind.name}<small>{kind.count}건</small></th>
      <td>
        <b>{kind.mid}<span>만 원</span></b>
        <div className="bar" aria-hidden="true"><i style={{ left: at(kind.low), width: `${((kind.high - kind.low) / scale) * 100}%` }} />{rent && <em style={{ left: at(rent) }} />}</div>
        <small>절반은 {kind.low}~{kind.high}만 원</small>
      </td>
    </tr>)}
    {rent && <tr className="bar-axis"><td /><td><div><strong style={{ left: `clamp(40px, ${at(rent)}, calc(100% - 40px))` }}>이 방 {rent}만</strong></div></td></tr>}
    {rents && <tr className="info-basis"><td colSpan={2}>보증금 {rents.deposit.join('~')}만 원, {rents.size.join('~')}㎡끼리 비교</td></tr>}
  </InfoTable>;
}

export type InfoForm = { address: string; facing: string; floor: string; deposit: string; rent: string };
export const EMPTY_INFO: InfoForm = { address: '', facing: '', floor: '', deposit: '', rent: '' };
export const toInfo = (form: InfoForm) => ({ address: form.address.trim(), facing: form.facing || null, floor: Number(form.floor) || null, deposit: form.deposit ? Number(form.deposit) : null, rent: Number(form.rent) || null });

/** 주소·층수·창 방향·보증금·월세 칸. 방 정보 창과 새 방 담기 화면이 같이 쓴다. */
export function InfoFields({ form, onChange, hint, query, busy, onError }: { form: InfoForm; onChange: Dispatch<SetStateAction<InfoForm>>; hint: string; query: string; busy: boolean; onError: (message: string | null) => void }) {
  const [finding, setFinding] = useState(false);
  const finderRef = useRef<HTMLDivElement>(null);
  const set = (part: Partial<InfoForm>) => onChange((prev) => ({ ...prev, ...part }));

  async function find() {
    if (finding) { setFinding(false); return; }
    onError(null); setFinding(true);
    try {
      const Postcode = await loadPostcode();
      if (!finderRef.current) return;
      finderRef.current.replaceChildren();
      new Postcode({ width: '100%', height: '100%', oncomplete: (data) => { set({ address: data.roadAddress || data.autoRoadAddress }); setFinding(false); } }).embed(finderRef.current, { q: /[동가로길]\s*[\d-]+$/.test(query) ? query : undefined });
    } catch (err) { setFinding(false); onError(err instanceof Error ? err.message : '주소 찾기를 열지 못했어요.'); }
  }

  return <>
    <label>주소<input value={form.address} onChange={(event) => set({ address: event.target.value })} maxLength={100} autoComplete="off" placeholder={hint} /></label>
    <button type="button" className="info-find" aria-expanded={finding} disabled={busy} onClick={() => void find()}>{finding ? '닫기' : '주소 찾기'}</button>
    {finding && <div className="info-finder" ref={finderRef} />}
    <label>층수<input value={form.floor} onChange={(event) => set({ floor: event.target.value })} inputMode="numeric" pattern="[1-9][0-9]?" title="숫자만 (3층은 3)" autoComplete="off" placeholder="3" /></label>
    <label>큰 창 방향<select value={form.facing} onChange={(event) => set({ facing: event.target.value })}><option value="">모름</option>{FACINGS.map((item) => <option key={item} value={item}>{item}향</option>)}</select></label>
    <label>보증금(만 원)<input value={form.deposit} onChange={(event) => set({ deposit: event.target.value })} inputMode="numeric" pattern="[0-9]{1,5}" title="만 원 단위 숫자만 (1천만 원은 1000)" autoComplete="off" placeholder="1000" /></label>
    <label>월세(만 원)<input value={form.rent} onChange={(event) => set({ rent: event.target.value })} inputMode="numeric" pattern="[0-9]{1,4}" title="만 원 단위 숫자만 (70만 원은 70)" autoComplete="off" placeholder="70" /></label>
  </>;
}

const LEVELS = {
  good: { label: '좋음', mark: 'm7 12.5 3.5 3.5L17 9' },
  normal: { label: '보통', mark: 'M8 12h8' },
  bad: { label: '아쉬움', mark: 'M12 6.5v6.5m0 3.5v.2' },
};

/** 이 방의 한 줄 결론과 항목별 판단, 월세·편의시설·치안·일조량·전망 표를 보여 준다. */
export default function RoomInfo({ roomId, opens }: { roomId: string; opens: number }) {
  const [room, setRoom] = useState<RoomInfoOut | null>(null);
  const [form, setForm] = useState(EMPTY_INFO);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headRef = useRef<HTMLElement>(null);

  const saved = (item: RoomInfoOut): InfoForm => ({ address: '', facing: item.facing ?? '', floor: String(item.floor ?? ''), deposit: String(item.deposit ?? ''), rent: String(item.rent ?? '') });
  function show(item: RoomInfoOut) { setRoom(item); setForm(saved(item)); setError(null); setEditing(!item.area && !item.facing); }

  useEffect(() => {
    const fail = () => setError('방 정보를 불러오지 못했어요. 새로고침해 주세요.');
    api.listRoomInfo().then((list) => { const item = list.find(({ id }) => id === roomId); if (!item) fail(); else if (room) setRoom(item); else show(item); }, fail);
    // 창을 열 때마다 새로 받는다. 3D가 완성되면 햇빛이 닿는 깊이가 더해지기 때문이다. 적던 칸은 건드리지 않는다
  }, [roomId, opens]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null); setBusy(true);
    try {
      show(await api.saveRoomInfo(roomId, toInfo(form))); headRef.current?.focus();
    } catch (err) { setError(err instanceof Error ? err.message : '연결하지 못했어요. 다시 해 주세요.'); } finally { setBusy(false); }
  }

  const alert = error && <p className="archive-form-error" role="alert">{error}</p>;
  if (!room) return <div className="room-info">{alert || <p className="info-note" role="status">방 정보를 불러오고 있어요.</p>}</div>;

  const changed = JSON.stringify(form) !== JSON.stringify(saved(room));
  return <div className="room-info">
    <header className="info-head" ref={headRef} tabIndex={-1}>
      <h2>{room.title} <small>{[room.area, room.floor && `${room.floor}층`, room.facing && `큰 창 ${room.facing}향`, room.rent && `월세\u00a0${room.deposit ?? '?'}/${room.rent}`].filter(Boolean).join(' · ')}</small></h2>
      {room.summary && <p>{room.summary}</p>}
    </header>
    {!!room.points.length && <ul className="info-points">{room.points.map(({ name, level, line, why }) => <li key={name}>
      <svg className={`is-${level}`} viewBox="0 0 24 24" role="img" aria-label={LEVELS[level].label}><path d={LEVELS[level].mark} /></svg>
      <span>{name}</span><p><strong>{line}</strong>{why && <small>{why}</small>}</p>
    </li>)}</ul>}
    {(room.area || room.facing) && <div className="info-board">
      <RentTable rents={room.rents} rent={room.rent} />
      <InfoTable title="편의시설" basis="직선거리" empty={!room.places.length && '주소를 넣으면 볼 수 있어요'}>
        {room.places.map((place) => <Distance key={place.name} place={place} note={place.count > 0 ? `300m 안에 ${place.count}곳` : undefined} />)}
      </InfoTable>
      <InfoTable title="치안" basis={room.area ? `2025년 ${room.area.split(' ')[0]} 전체` : '2025년 경찰청 통계'} empty={!room.crime.length && '주소를 넣으면 볼 수 있어요'}>
        {room.crime.map(({ name, rate, seoul }) => <tr key={name}><th scope="row">{name}<small>1만 명당 한 해</small></th><td><b>{rate}<span>건</span></b><small>서울 중간 {seoul}건</small></td></tr>)}
        {room.safety.map((place) => <Distance key={place.name} place={place} note="2023년 자료" />)}
      </InfoTable>
      <div><InfoTable title="일조량" basis="앞이 트여 있을 때" empty={!room.sun ? '큰 창 방향을 고르면 볼 수 있어요' : !room.sun.length && '3D 방에 창이 없어 계산할 수 없어요'}>
        {room.sun?.map(({ season, hours, spans, depth }) => <tr key={season} className="info-bar">
          <th scope="row">{season}<small>{season === '겨울' ? '동지' : '하지'}</small></th>
          <td>
            {hours ? <b>{hours}<span>시간</span></b> : <b className="is-none">거의 안 들어요</b>}
            <div className="bar" aria-hidden="true">{spans.map(([from, to]) => <i key={from} style={{ left: percent(from - DAY_START), width: percent(to - from) }} />)}</div>
            <small>{spans.map(([from, to]) => `${hour(from)}~${hour(to)}`).join(', ')}{depth !== null && (depth >= 1 ? `, 한낮에 방 안 ${depth}m까지` : `, 한낮에 창가 ${depth}m만`)}</small>
          </td>
        </tr>)}
        {!!room.sun?.length && <tr className="bar-axis" aria-hidden="true"><td /><td><div>{[6, 12, 18].map((at) => <span key={at} style={{ left: percent(at * 60 - DAY_START) }}>{at}시</span>)}</div></td></tr>}
      </InfoTable>
      <InfoTable title="전망" basis="동네 건물과 비교" empty={room.view === null && (room.area && room.floor ? '건물이 적은 동네라 계산하지 않았어요' : '주소와 층수를 넣으면 볼 수 있어요')}>
        <tr><th scope="row">{room.floor}층</th><td><b>{room.view}<span>%</span></b><small>{room.area?.split(' ')[1]} 건물 중 더 낮은 곳</small></td></tr>
      </InfoTable></div>
    </div>}
    {editing ? <>
      <form className="info-form" onSubmit={(event) => void save(event)}>
        <InfoFields form={form} onChange={setForm} hint={room.area ? '바꿀 때만 넣어 주세요' : '예: 강남구 봉은사로48길 44'} query={room.title} busy={busy} onError={setError} />
        <button type="submit" className="archive-primary" disabled={busy || !changed}>{busy ? '정리하는 중' : '정보 보기'}</button>
      </form>
      {alert}
      <p className="info-note">서울 주소만 돼요. 주소는 저장하지 않고 동네 이름, 적은 층수와 월세, 계산한 값만 남겨요.</p>
    </> : <p className="info-note">공공데이터로 계산한 값이라 실제와 다를 수 있어요. <button onClick={() => setEditing(true)}>주소·층수·월세 바꾸기</button></p>}
  </div>;
}
