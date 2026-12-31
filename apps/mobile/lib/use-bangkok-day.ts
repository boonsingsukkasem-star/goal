import { getDateKey } from "@goal-app/config";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { AppState } from "react-native";

function currentDay() {
  return getDateKey(new Date(Date.now()));
}

export function useBangkokDay() {
  const [day, setDay] = useState(currentDay);
  useFocusEffect(
    useCallback(() => {
      const check = () => setDay(currentDay());
      let timer: ReturnType<typeof setInterval> | undefined;
      function sync() {
        clearInterval(timer);
        if (AppState.currentState === "background" || AppState.currentState === "inactive") return;
        check();
        timer = setInterval(check, 15000);
      }
      const listener = AppState.addEventListener("change", sync);
      sync();
      return () => {
        listener.remove();
        clearInterval(timer);
      };
    }, []),
  );
  return day;
}
