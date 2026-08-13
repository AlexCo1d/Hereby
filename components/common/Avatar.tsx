import { Image } from "expo-image";
import { View, Pressable } from "react-native";
import { router } from "expo-router";

type Props = {
  uri: string;
  size?: number;
  ring?: boolean;
  /** Pass the person's id to make the face tappable — it opens their public
   *  profile. Deliberately opt-in: avatars inside a list card belong to the
   *  card's own tap target, and hijacking those would make the row feel
   *  unpredictable. Only standalone "this is a person" avatars set it. */
  userId?: string;
};

export function Avatar({ uri, size = 44, ring, userId }: Props) {
  const circle = (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        borderWidth: ring ? 2 : 0,
        borderColor: "#FF6B35",
      }}
    >
      <Image
        source={{ uri }}
        style={{ width: "100%", height: "100%" }}
        contentFit="cover"
        transition={150}
      />
    </View>
  );
  if (!userId) return circle;
  return (
    <Pressable
      onPress={() => router.push(`/user/${userId}` as any)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      hitSlop={4}
    >
      {circle}
    </Pressable>
  );
}
