import mongoose from "mongoose";

// The Designation page's list (Executive, Associate, Manager ...): the
// choices of the Designation dropdown on Add / Edit Employee. An employee's
// designation itself stays plain text on their profile, so deleting a name
// here changes no one.
const designationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true
    }
  },
  {
    timestamps: true
  }
);

export default mongoose.model("Designation", designationSchema);
