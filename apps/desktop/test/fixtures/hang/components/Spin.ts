import { defineComponent } from "kinetic";

// Never returns: the preview's watchdog has to stop this clip.
export default defineComponent({
  name: "Spin",
  props: {},
  draw() {
    for (;;) {
      // loop forever
    }
  },
});
