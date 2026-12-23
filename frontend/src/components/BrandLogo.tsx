import { Link } from 'react-router-dom';
import '../brand.css';

export default function BrandLogo() {
  return <Link className="archive-logo brand-logo" to="/" aria-label="봐방 홈"><img src="/bwabang-logo.png" alt="" width="44" height="44" /><span>bwabang</span></Link>;
}
