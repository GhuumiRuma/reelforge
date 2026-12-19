import { Newspaper } from 'lucide-react';
import { openNewsroom } from '../../lib/navigation/route';

/** The Newsroom's way in from Home: shows, scripts and a camera with a prompter the video never sees. */
export function NewsroomButton() {
  return (
    <button className="new-project alt wide" onClick={openNewsroom}>
      <Newspaper size={26} aria-hidden />
      <span>
        <b>Newsroom</b>
        <small>Record news segments with a teleprompter</small>
      </span>
    </button>
  );
}
