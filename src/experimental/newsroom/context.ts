import { createContext, useContext } from 'react';

/** What the camera's parts can ask of the screen around them, which owns the sheets. */
export interface NewsroomActions {
  /** Opens the sheet that edits a story and the words it reads. */
  editStory(id: string): void;
}

const NewsroomContext = createContext<NewsroomActions>({ editStory: () => undefined });

export const NewsroomProvider = NewsroomContext.Provider;

export const useNewsroomActions = () => useContext(NewsroomContext);
