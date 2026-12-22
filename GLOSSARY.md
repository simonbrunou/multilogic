# Multilogic vocabulary

| Term | Meaning |
| --- | --- |
| Instance | The puzzle as given, before the player's moves. The serialized instance travels in worker responses and saves. |
| Deduction | A puzzle with a stored solution. Sudoku, Tectonic, Kakuro and Yakuso use this model. |
| Construction | A puzzle with rules for accepting a finished board. Greco-Latin accepts a valid construction without comparing it with a stored answer. |
| Requested difficulty | The band the player chose, or medium for a daily. |
| Achieved difficulty | The band the generator reports for the instance it produced. |
| Live | The generation worker produced the board for this seed. |
| Baked | The app selected an existing board in the fallback bundle. |
| Slot | The local save location for one type in free play or one type and UTC date in daily play. |
| Recorded | This board has already contributed a win to statistics. The player can undo the final move. |
