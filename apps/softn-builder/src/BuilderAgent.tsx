import '../../softn-game/src/style.css';
import StudioAgent from '../../softn-game/src/StudioAgent';

// Keep the private source workspace separate from Builder's project store,
// recent files, editor host connection and normal preview database.
export default function BuilderAgent() {
  return <StudioAgent appOnly cancel={() => location.replace(location.pathname)}/>;
}
