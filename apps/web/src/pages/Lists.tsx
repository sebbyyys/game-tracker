import { useSearch } from "@tanstack/react-router";
import { OneList } from "../components/lists/OneList.tsx";
import { Overview } from "../components/lists/Overview.tsx";
import "../styles/achievements.css"; // the game search box
import "../styles/lists.css";

/** /lists: your lists and the best-of lists; `?list=<id>` shows one of yours. */
export function ListsPage() {
  const { list } = useSearch({ from: "/lists" });
  return list ? <OneList id={list} /> : <Overview />;
}
