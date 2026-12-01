import { defineComponent } from "kinetic";

export default defineComponent({
  name: "Boom",
  props: {},
  draw() {
    throw new Error("Boom could not draw: the data is missing");
  },
});
