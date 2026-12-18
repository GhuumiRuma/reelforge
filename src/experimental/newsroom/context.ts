import { createContext, useContext } from 'react';
import type { LivePicture } from '../../engine/camera/state';

/** What the camera's parts can ask of the screen around them, which owns the sheets. */
export interface NewsroomActions {
  /** Opens the sheet that edits a story and the words it reads. */
  editStory(id: string): void;
  /** Opens the script library, on one script when it has an id. */
  editScript(id?: string): void;
  /** Opens a story's takes, to watch them and choose the one the show keeps. */
  reviewStory(id: string): void;
  /** Opens the teleprompter's settings. */
  openPrompter(): void;
  /** Opens the story types, to add, rename and delete the ones made here. */
  manageTypes(): void;
  /** Opens the graphics' style and the saved looks. */
  openGraphics(): void;
  /** Puts a saved look on the camera's picture. With no id it puts the plain picture, as the camera opens. Does nothing at the desk. */
  applyLook(id: string | null): void;
  /** How the camera's picture is set right now, or null when it isn't open. */
  currentPicture(): LivePicture | null;
}

const NewsroomContext = createContext<NewsroomActions>({
  editStory: () => undefined,
  editScript: () => undefined,
  reviewStory: () => undefined,
  openPrompter: () => undefined,
  manageTypes: () => undefined,
  openGraphics: () => undefined,
  applyLook: () => undefined,
  currentPicture: () => null,
});

export const NewsroomProvider = NewsroomContext.Provider;

export const useNewsroomActions = () => useContext(NewsroomContext);
